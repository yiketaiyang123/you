/**
 * src/combat-v7.js — 新战斗引擎（v7）
 * ============================================================================
 * 规则依据：
 *   docs/战斗词条表.md（v1.10 · 61 条）
 *   docs/物品技能生成协议.md（技能 / 目标 / 范围 / 伤害）
 *   已敲定方案/04_UI原型/battle_v7.html
 *
 * 与旧 combat-keeper 的关系：
 *   不复用旧的三击配牌流程。旧文件只留着做历史测试；战斗页与新测试台只走这里。
 *
 * 边界：纯计算，不碰 DOM / MVU / AI。结果通过 events + lines 返回。
 */

import { LEXICON, LEXICON_BY_ID, valueAt } from './lexicon_data.js';

export const V7_VERSION = '1.0';
export const BEATS_PER_ROUND = 1;       // v7：一个单位一回合只行动一次
export const FRONT_LIMIT = 3;            // 单体技能只够得到前 3 名存活
export const DEF_K = 2000;

/** v7 原型定稿的评级表。 */
export const GRADES = [
    { min: 30, rate: 2.0, word: '暴击' },
    { min: 25, rate: 1.5, word: '重击' },
    { min: 20, rate: 1.3, word: '命中' },
    { min: 11, rate: 1.0, word: '命中' },
    { min: 8, rate: 0.6, word: '擦伤' },
    { min: 4, rate: 0.4, word: '擦伤' },
];

const ATTRS = ['str', 'agi', 'con', 'int', 'spi'];
const ATTR_CN = { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神' };
const ELEM = { str: '灼热', agi: '锐风', con: '磐岩', int: '冰冷', spi: '幽冥' };
const RANGE_CAP = { 普通: 2, 优良: 3, 稀有: 4, 史诗: 5, 传说: 6, 神话: 8 };

function num(v, d = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : d;
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

/* ============================ 随机 ============================ */

function hash32(str) {
    let h = 2166136261 >>> 0;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
}
function mulberry32(a) {
    let t = a >>> 0;
    return function () {
        t = (t + 0x6D2B79F5) >>> 0;
        let r = Math.imul(t ^ (t >>> 15), 1 | t);
        r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
}
export function rngFrom(seed) {
    const r = mulberry32(hash32(seed));
    return {
        next: r,
        d20: () => 1 + Math.floor(r() * 20),
    };
}

/* ============================ 单位 ============================ */

function normAttrs(a) {
    const out = {};
    ATTRS.forEach(k => { out[k] = num(a && (a[k] ?? a[ATTR_CN[k]])); });
    return out;
}
function pool(v, fallback) {
    const n = num(v, NaN);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : Math.floor(fallback);
}
function normalizeLex(list) {
    return (Array.isArray(list) ? list : []).map(x => {
        if (typeof x === 'string') return { id: x, lv: 1, used: 0 };
        return {
            id: String(x && (x.id || x.name) || ''),
            lv: clamp(Math.round(num(x && x.lv, 1)), 1, 6),
            used: Math.max(0, Math.round(num(x && x.used))),
        };
    }).filter(x => x.id && LEXICON_BY_ID.has(x.id));
}
function tierIndex(level) {
    return clamp(Math.ceil(num(level, 1) / 4) - 1, 0, 6);
}
function tierCoef(level) { return [2, 2.8, 4, 8, 15, 35, 80][tierIndex(level)] || 2; }

export function createFighter(spec = {}) {
    const level = clamp(Math.round(num(spec.level, 1)), 1, 99);
    const hpMax = pool(spec.hp && spec.hp.max, 100 * tierCoef(level));
    const mpMax = pool(spec.mp && spec.mp.max, 0);
    const spMax = pool(spec.sp && spec.sp.max, 0);
    const f = {
        id: String(spec.id || spec.name || ('u' + Math.random().toString(36).slice(2, 7))),
        name: String(spec.name || '无名者'),
        side: spec.side === 'enemy' ? 'enemy' : 'ally',
        level,
        tier: num(spec.tier, tierIndex(level) + 1),
        pos: Math.max(1, Math.round(num(spec.pos, 1))),
        attrs: normAttrs(spec.attrs),
        atk: num(spec.atk),
        def: num(spec.def),
        hit: num(spec.hit),
        eva: num(spec.eva),
        hp: { cur: clamp(num(spec.hp && spec.hp.cur, hpMax), 0, hpMax), max: hpMax },
        mp: { cur: clamp(num(spec.mp && spec.mp.cur, mpMax), 0, mpMax), max: mpMax },
        sp: { cur: clamp(num(spec.sp && spec.sp.cur, spMax), 0, spMax), max: spMax },
        shield: Math.max(0, num(spec.shield)),
        lex: normalizeLex(spec.lex),
        status: [],
        skills: Array.isArray(spec.skills) ? spec.skills.slice() : [],
        items: Array.isArray(spec.items) ? spec.items.slice() : [],
        cd: {},
        uses: {},
        alive: true,
        slots: { attack: false, action: false },
        guard: 0,
        turnCount: 0,
    };
    f.alive = f.hp.cur > 0;
    return f;
}

/* ============================ 词条读取 ============================ */

/**
 * 单位当前生效的词条：常驻 lex + 由技能/道具挂上的状态词条。
 * 同一个词条同名只取最高等级（状态刷新，不叠层）。
 */
export function lexRefs(unit) {
    const out = [];
    (unit && unit.lex || []).forEach(item => {
        const entry = LEXICON_BY_ID.get(item.id);
        if (entry) out.push({ entry, lv: item.lv, item });
    });
    (unit && unit.status || []).forEach(s => {
        if (!s || !s.lexId) return;
        const entry = LEXICON_BY_ID.get(s.lexId);
        if (entry) out.push({ entry, lv: s.lv || 1, item: s });
    });
    return out;
}
function lexValues(unit, hook) {
    return lexRefs(unit).filter(x => x.entry.hook === hook);
}
function lexSum(unit, hook) {
    return lexValues(unit, hook).reduce((a, x) => a + num(valueAt(x.entry, x.lv)), 0);
}
function attrBonus(unit, attr) {
    return lexRefs(unit).reduce((a, x) => {
        if (x.entry.hook !== 'check_up' && x.entry.hook !== 'check_down') return a;
        if (x.entry.attr !== attr) return a;
        const v = num(valueAt(x.entry, x.lv));
        return a + (x.entry.hook === 'check_down' ? -v : v);
    }, 0);
}
function statusAttrBonus(unit, attr) {
    return (unit && unit.status || []).reduce((a, s) => {
        if (!s || !s.attr) return a;
        return a + (s.attr[attr] || 0);
    }, 0);
}
function statMods(unit) {
    const out = { hit: 0, eva: 0, init: 0, resist: 0, dmgIn: 0 };
    lexRefs(unit).forEach(({ entry, lv }) => {
        const v = num(valueAt(entry, lv));
        switch (entry.hook) {
            case 'hit_up': out.hit += v; break;
            case 'hit_down': out.hit -= v; break;
            case 'eva_up': out.eva += v; break;
            case 'eva_down': out.eva -= v; break;
            case 'init_up': out.init += v; break;
            case 'fortify': out.dmgIn += v; break;
            case 'resist_up': out.resist += v; break;
            case 'resist_down': out.resist -= v; break;
            default: break;
        }
    });
    (unit && unit.status || []).forEach(s => {
        if (s && s.mods) {
            out.hit += num(s.mods.hit);
            out.eva += num(s.mods.eva);
            out.init += num(s.mods.init);
            out.resist += num(s.mods.resist);
            out.dmgIn += num(s.mods.dmgIn);
        }
    });
    return out;
}
function hasLex(unit, hook) { return lexValues(unit, hook).length > 0; }
function firstLex(unit, hooks) {
    const names = Array.isArray(hooks) ? hooks : [hooks];
    return lexRefs(unit).find(x => names.includes(x.entry.hook)) || null;
}
/* ============================ 目标 / 卡 ============================ */

const TARGET_MAP = [
    [/^自身$/, 'self'],
    [/^单体友方$/, 'ally'],
    [/^全体友方$|^友方全体$/, 'allAllies'],
    [/^单体敌方$/, 'enemy'],
    [/^全体敌方$|^敌方全体$/, 'allEnemies'],
    [/^2名敌方$|^2个敌方$/, 'twoEnemies'],
    [/^3名敌方$|^3个敌方$/, 'threeEnemies'],
    [/^环境$/, 'environment'],
];

export function normalizeTarget(spec = {}) {
    const raw = String(spec.target || spec.targetMode || '').trim();
    const en = {
        self: 'self', ally: 'ally', allAllies: 'allAllies', enemy: 'enemy',
        allEnemies: 'allEnemies', twoEnemies: 'twoEnemies', threeEnemies: 'threeEnemies',
        environment: 'environment',
    };
    if (en[raw]) return en[raw];
    // AOE 标记优先于单目标字样：battle_v7 的原型用 aoe/aoeBuff/teamBuff 表示全体。
    if (spec.aoeBuff) return 'allEnemies';
    if (spec.teamBuff) return 'allAllies';
    if (spec.aoe) return /友|ally/i.test(raw) ? 'allAllies' : 'allEnemies';
    for (const [re, mode] of TARGET_MAP) if (re.test(raw)) return mode;
    if (spec.self) return 'self';
    if (spec.kind === 'defend' || spec.kind === 'flee') return 'self';
    if (spec.kind === 'heal' || spec.heal > 0) return 'ally';
    return 'enemy';
}
function targetCount(mode) {
    if (mode === 'twoEnemies') return 2;
    if (mode === 'threeEnemies') return 3;
    if (mode === 'allEnemies' || mode === 'allAllies') return Infinity;
    return 1;
}
function parseRange(card) {
    let r = num(card.range, 0);
    if (!r && card.tags) {
        const m = String(card.tags).match(/范围\s*[:：]\s*(\d+)/);
        if (m) r = num(m[1]);
    }
    return Math.max(0, r);
}
/**
 * 协议技能把伤害写成效果行（［60%物理伤害］），数值不在 base.power 里。
 * 卡池对象可能只带 effectText / effects / desc，所以这里补读一次。
 * 多行 60% = 多段；单行 100% = 一段。显式 pct/hits 永远优先。
 */
function damagePatternFrom(card) {
    if (card && (card.pct != null || card.multiplier != null || card.damagePct != null)) {
        return { pct: num(card.pct ?? card.multiplier ?? card.damagePct, 1), hits: Math.max(1, num(card.hits, 1)) };
    }
    const bits = [];
    const add = v => { if (v != null) bits.push(typeof v === 'string' ? v : JSON.stringify(v)); };
    add(card && card.effectText);
    add(card && card.desc);
    add(card && card.tags);
    add(card && card.raw);
    add(card && card.effects);
    const text = bits.join(' ');
    const matches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*%\s*(?:物理|灼热|冰冷|锐风|磐岩|幽冥|精神)?\s*伤害/g)]
        .map(m => num(m[1]) / 100).filter(v => v > 0);
    if (matches.length) return { pct: Math.max(...matches), hits: Math.max(1, matches.length) };
    return { pct: 1, hits: Math.max(1, num(card.hits, 1)) };
}
function cardSlot(card) {
    if (!card) return 'action';
    if (card.kind === 'atk' || card.kind === 'basic') return 'attack';
    return 'action';
}
function normalizeCard(input, owner) {
    if (!input) return null;
    const c = typeof input === 'string' ? { name: input } : Object.assign({}, input);
    const name = String(c.name || c.n || '').trim();
    if (!name) return null;
    const kind = c.kind || (num(c.power) > 0 ? 'atk'
        : c.heal > 0 ? 'heal'
            : c.slotCost === 'action' ? 'act' : 'atk');
    const pat = damagePatternFrom(c);
    const targetMode = normalizeTarget(c);
    const rawRange = parseRange(c);
    const q = String(c.quality || c.q || '').trim();
    const range = q && RANGE_CAP[q] ? Math.min(rawRange, RANGE_CAP[q]) : rawRange;
    const costRaw = c.cost != null ? c.cost : (c.base && c.base.cost);
    const costMp = Number(c.mp != null ? c.mp : (costRaw && typeof costRaw === 'object' ? costRaw.mp : costRaw)) || 0;
    const costSp = Number(c.sp != null ? c.sp : (costRaw && typeof costRaw === 'object' ? costRaw.sp : 0)) || 0;
    return {
        ...c,
        name,
        kind,
        speed: c.speed || c.costSlot || (kind === 'atk' ? 'attack' : 'action'),
        power: num(c.power || (c.base && c.base.power)),
        pct: Math.max(0, pat.pct),
        hits: Math.max(1, c.hits != null ? num(c.hits, 1) : pat.hits),
        heal: num(c.heal || (c.base && c.base.heal)),
        shield: num(c.shield),
        cost: {
            mp: Math.max(0, costMp),
            sp: Math.max(0, costSp),
        },
        cd: Math.max(0, num(c.cd)),
        uses: Math.max(0, num(c.uses)),
        aoe: !!c.aoe || targetMode === 'allEnemies' || targetMode === 'allAllies',
        targetMode,
        targetCount: targetCount(targetMode),
        range,
        attr: c.attr || (c.mainAttr) || null,
        dmgType: c.dmgType || null,
        lex: normalizeLex(c.lex).map(x => ({ ...x, entry: LEXICON_BY_ID.get(x.id) })).filter(x => x.entry),
        ownerId: owner ? owner.id : '',
    };
}
export function cardsOf(unit) {
    const out = [];
    (unit && unit.skills || []).forEach(s => {
        const c = normalizeCard(s, unit);
        if (c) out.push(c);
    });
    (unit && unit.items || []).forEach(s => {
        const c = normalizeCard(Object.assign({ item: true }, s), unit);
        if (c) out.push(c);
    });
    if (!out.some(c => c.basic)) out.push(normalizeCard({ name: '普通攻击', kind: 'atk', basic: true, power: 0 }, unit));
    if (!out.some(c => c.kind === 'defend')) out.push(normalizeCard({ name: '防御', kind: 'defend', target: 'self' }, unit));
    return out;
}

/* ============================ 战斗状态 ============================ */

export function createBattle(opts = {}) {
    const seed = String(opts.seed || Date.now());
    const st = {
        v: 7,
        seed,
        name: opts.name || '遭遇战',
        round: 0,
        beat: 0,
        beatsPerRound: 1,
        actions: 0,
        phase: 'round',
        order: [],
        turnIndex: -1,
        activeId: '',
        allies: (opts.allies || []).map(s => createFighter({ ...s, side: 'ally' })),
        enemies: (opts.enemies || []).map(s => createFighter({ ...s, side: 'enemy' })),
        lines: [],
        events: [],
        itemUses: [],
        over: false,
        outcome: '',
        startedAt: Date.now(),
        focusFire: opts.focusFire || '',
        support: opts.support || '',
        tactic: opts.tactic || 'focus',
        rngSeed: seed,
    };
    beginRound(st);
    return st;
}

export function allFighters(st, aliveOnly = false) {
    const list = (st.allies || []).concat(st.enemies || []);
    return aliveOnly ? list.filter(f => f && f.alive) : list;
}
export function sideOf(st, side, aliveOnly = true) {
    const list = side === 'enemy' ? (st.enemies || []) : (st.allies || []);
    return aliveOnly ? list.filter(f => f && f.alive) : list;
}
export function findFighter(st, id) {
    return allFighters(st).find(f => f.id === id || f.name === id) || null;
}
export function currentFighter(st) {
    return findFighter(st, st.activeId);
}
function rngFor(st, salt) {
    return rngFrom([st.seed, st.round, st.beat, st.actions, salt].join('|'));
}
function pushLine(st, line) {
    if (!line) return;
    st.lines.push(String(line));
}
function pushEvent(st, ev) {
    st.events.push(Object.assign({ round: st.round, beat: st.beat }, ev));
}

/* ============================ 状态 ============================ */

function statusValue(entry, lv) {
    return num(valueAt(entry, lv));
}
function statusFromEntry(entry, lv, turns) {
    if (!entry) return null;
    const t = Math.max(1, Math.round(num(turns, 1)));
    const s = {
        id: 'lex-' + entry.id,
        lexId: entry.id,
        name: entry.name,
        lv,
        turns: t,
        t,
    };
    const v = statusValue(entry, lv);
    switch (entry.hook) {
        case 'dot_pct': s.dotPct = v; break;
        case 'heal': s.healPct = v; break;
        case 'shield': s.shieldPct = v; break;
        case 'fortify': s.dmgIn = v; break;
        case 'block': s.reducePct = v; s.perHit = true; break;
        case 'deflect': s.reducePct = v; s.perHit = true; break;
        case 'thorns': s.thornsPct = v; break;
        case 'cover': s.coverPct = v; break;
        case 'counter': s.counterDmg = v; break;
        case 'assist': s.assistDmg = v; break;
        case 'sure_hit': s.sureHit = true; break;
        case 'check_up': case 'check_down': s.attr = { [entry.attr]: entry.hook === 'check_down' ? -v : v }; break;
        case 'hit_up': s.mods = { hit: v }; break;
        case 'hit_down': s.mods = { hit: -v }; break;
        case 'eva_up': s.mods = { eva: v }; break;
        case 'eva_down': s.mods = { eva: -v }; break;
        case 'init_up': s.mods = { init: v }; break;
        case 'resist_up': s.mods = { resist: v }; break;
        case 'resist_down': s.mods = { resist: -v }; break;
        case 'guard_shield': case 'guard_heal':
            s.guard = true;
            s.guardPct = v;
            s.guardKind = entry.hook;
            s.guardBuff = entry.onGuardBuff;
            s.maxTrigger = entry.maxTrigger || 3;
            s.used = 0;
            break;
        case 'interrupt_action': case 'disrupt_attack': case 'suppress_both':
            s.interrupt = true;
            s.interruptDmg = v;
            break;
        case 'armor_pen': s.armorPenPct = v; break;
        case 'ignore_shield': s.ignoreShieldPct = v; break;
        case 'flat_dmg': s.flat = v; break;
        case 'true_dmg': s.trueDmg = v; break;
        default: break;
    }
    return s;
}
function addStatus(unit, s) {
    if (!unit || !s || !s.id) return null;
    const turns = Math.max(1, Math.round(num(s.turns ?? s.t, 1)));
    const old = unit.status.find(x => x.id === s.id);
    if (old) {
        // 同名取更高等级；持续时间取较长者；不叠加
        if (s.lv > old.lv) {
            Object.assign(old, s, { turns: Math.max(turns, old.turns || 0) });
        } else {
            old.turns = Math.max(old.turns || 0, turns);
            old.t = old.turns;
        }
        return old;
    }
    const item = Object.assign({}, s, { turns, t: turns });
    unit.status.push(item);
    return item;
}
function removeStatus(unit, id) {
    if (!unit) return;
    unit.status = unit.status.filter(s => s.id !== id);
}
function tickStatus(st, unit) {
    if (!unit || !unit.alive) return;
    const dotLines = [];
    const before = unit.hp.cur;
    unit.status.slice().forEach(s => {
        if (!s) return;
        if (s.dotPct > 0) {
            const dmg = Math.max(1, Math.round(unit.hp.max * s.dotPct / 100));
            applyHp(unit, -dmg);
            dotLines.push(`${unit.name}受【${s.name}】${dmg}`);
        }
        if (s.healPct > 0) {
            const heal = Math.max(1, Math.round(unit.hp.max * s.healPct / 100));
            applyHp(unit, heal);
        }
        if (s.shieldPct > 0) {
            applyShield(unit, unit.hp.max * s.shieldPct / 100);
        }
        if (s.regen > 0) applyHp(unit, Math.max(1, Math.round(s.regen)));
        // 格挡/偏斜是「按次」消耗，由受击时扣；不要被回合开始提前扣掉。
        if (!s.perHit) s.turns = Math.max(0, num(s.turns) - 1);
    });
    unit.status = unit.status.filter(s => s.turns > 0);
    if (unit.status.some(s => s.id === 'shield')) {
        // 护盾状态到期时清空护盾池
    } else if (!lexRefs(unit).some(x => x.entry.hook === 'shield')) {
        unit.shield = 0;
    }
    if (dotLines.length) dotLines.forEach(l => pushLine(st, l));
    if (unit.hp.cur !== before && unit.hp.cur <= 0) kill(unit);
}

function kill(unit) {
    if (!unit) return;
    unit.hp.cur = 0;
    unit.alive = false;
    unit.slots = { attack: true, action: true };
}

/* ============================ 轮 / 行动 ============================ */

function initOf(f) {
    return num(f.attrs && f.attrs.agi) + statMods(f).init;
}
function orderRound(st) {
    const list = allFighters(st, true);
    return list.map(f => ({ f, roll: rngFor(st, 'init:' + f.id).d20() + initOf(f) }))
        .sort((a, b) => (b.roll - a.roll) || (initOf(b.f) - initOf(a.f)) || String(a.f.id).localeCompare(String(b.f.id)))
        .map(x => x.f);
}
function resetSlots(st) {
    allFighters(st).forEach(f => { f.slots = { attack: false, action: false }; f.guard = 0; });
    const cur = currentFighter(st);
    if (cur) { cur.slots = { attack: false, action: false }; cur.guard = 0; }
}
export function beginRound(st) {
    if (!st || st.over) return st;
    st.round = num(st.round) + 1;
    st.phase = 'round';
    st.turnIndex = 0;
    st.actions = 0;
    // 光环载体检查：这里只处理状态领域，普通词条无载体概念
    allFighters(st, true).forEach(f => tickStatus(st, f));
    st.order = orderRound(st);
    st.activeId = st.order[0] ? st.order[0].id : '';
    resetSlots(st);
    const names = st.order.map(f => f.name).join(' › ');
    pushLine(st, '回合 ' + st.round);
    if (names) pushLine(st, '行动顺序：' + names);
    pushEvent(st, { kind: 'round', round: st.round, order: st.order.map(f => f.id), text: names });
    checkEnd(st);
    return st;
}

export function currentOrderInfo(st) {
    const cur = currentFighter(st);
    return {
        round: st.round,
        order: st.order.map(f => f.id),
        turnIndex: st.turnIndex,
        activeId: st.activeId,
        active: cur ? cur.id : '',
        used: cur ? { ...cur.slots } : { attack: false, action: false },
    };
}

function nextTurn(st) {
    if (!st || st.over) return st;
    // 跳过已死亡/不存在的单位
    do {
        st.turnIndex += 1;
    } while (st.turnIndex < st.order.length && !st.order[st.turnIndex].alive);
    if (st.turnIndex >= st.order.length) {
        beginRound(st);
        return st;
    }
    const f = st.order[st.turnIndex];
    st.activeId = f.id;
    f.slots = { attack: false, action: false };
    f.guard = 0;
    st.phase = 'turn';
    return st;
}

export function endTurn(st) {
    if (!st || st.over) return st;
    const f = currentFighter(st);
    if (f) { f.slots = { attack: true, action: true }; }
    nextTurn(st);
    return st;
}

export function canUseSlot(st, unit, slot) {
    if (!unit || !unit.alive || st.over) return false;
    if (currentFighter(st) !== unit) return false;
    if (slot === 'attack' && unit.slots.attack) return false;
    if (slot === 'action' && unit.slots.action) return false;
    return true;
}

function cardUsable(st, unit, card) {
    if (!unit || !card) return { ok: false, reason: '无牌' };
    if (!canUseSlot(st, unit, cardSlot(card))) return { ok: false, reason: '本回合该槽已用' };
    if (card.uses > 0 && num(unit.uses[card.name]) >= card.uses) return { ok: false, reason: '本场次数已用完' };
    if (card.cd > 0 && num(unit.cd[card.name]) > st.round) return { ok: false, reason: '冷却中' };
    if (unit.mp.cur < card.cost.mp) return { ok: false, reason: 'MP 不足' };
    if (unit.sp.cur < card.cost.sp) return { ok: false, reason: 'SP 不足' };
    return { ok: true };
}

function legalTargets(st, actor, card) {
    const mode = card.targetMode;
    if (mode === 'self') return [actor];
    if (mode === 'environment') return [];
    const ally = mode === 'ally' || mode === 'allAllies';
    const pool = sideOf(st, ally ? actor.side : (actor.side === 'ally' ? 'enemy' : 'ally'), true)
        .slice().sort((a, b) => a.pos - b.pos);
    if (mode === 'allAllies' || mode === 'allEnemies') return pool;
    const take = mode === 'twoEnemies' ? 2 : mode === 'threeEnemies' ? 3 : 1;
    // v7：单体/指向技能的可选池是前 3 名存活，不是只准选第 1 名。
    return pool.slice(0, take === 1 ? FRONT_LIMIT : Math.min(take, FRONT_LIMIT));
}

function resolveTargets(st, actor, card, targetIds) {
    const legal = legalTargets(st, actor, card);
    if (!legal.length) return [];
    if (card.targetMode === 'self') return [actor];
    if (card.aoe || card.targetMode === 'allEnemies' || card.targetMode === 'allAllies') return legal;
    if (Array.isArray(targetIds) && targetIds.length) {
        const wanted = targetIds.map(id => findFighter(st, id)).filter(Boolean);
        return wanted.filter(f => legal.includes(f)).slice(0, card.targetCount);
    }
    const ids = Array.isArray(targetIds) ? targetIds : (targetIds ? [targetIds] : []);
    if (ids.length) {
        const wanted = ids.map(id => findFighter(st, id)).filter(Boolean);
        return wanted.filter(f => legal.includes(f)).slice(0, card.targetCount);
    }
    // 没有显式目标：单体按集火、多目标按集火优先补齐前排
    if (st.focusFire) {
        const f = legal.find(x => x.id === st.focusFire);
        if (f) return [f].concat(legal.filter(x => x !== f)).slice(0, card.targetCount);
    }
    return legal.slice(0, card.targetCount);
}

/* ============================ 数值 ============================ */

function gradeOf(total) {
    for (const g of GRADES) if (total >= g.min) return g;
    return { min: 0, rate: 0, word: '失手' };
}
function attrOf(f, card) {
    const key = card.attr || (card.dmgType === '能量' ? 'int'
        : card.dmgType === '精神' ? 'spi' : 'str');
    return num(f.attrs[key]) + attrBonus(f, key) + statusAttrBonus(f, key);
}
function hitValue(st, f, target, card) {
    const am = statMods(f);
    const dm = statMods(target);
    const d20 = rngFor(st, 'hit:' + f.id + ':' + target.id + ':' + card.name).d20();
    const total = d20 + f.hit + am.hit - (target.eva + dm.eva);
    return { d20, total, grade: gradeOf(total), atkHit: f.hit + am.hit, defEva: target.eva + dm.eva };
}
function cardLexSum(card, hook) {
    return (card && card.lex || []).reduce((a, x) => {
        if (!x || !x.entry || x.entry.hook !== hook) return a;
        return a + num(valueAt(x.entry, x.lv));
    }, 0);
}
function damageBase(actor, target, card, grade, targetCount) {
    const attr = attrOf(actor, card);
    const coef = tierCoef(actor.level);
    let base = attr * 10 * coef + card.power + actor.atk;
    base *= Math.max(0.01, card.pct || 1);
    base *= grade.rate;
    // 攻方/守方的增伤和减伤
    base *= (1 - clamp(statMods(target).dmgIn, 0, 95) / 100);
    base += lexSum(actor, 'flat_dmg') + cardLexSum(card, 'flat_dmg');
    // 破甲：只影响这一次
    const pen = clamp(lexSum(actor, 'armor_pen') + cardLexSum(card, 'armor_pen'), 0, 100);
    const def = Math.max(0, target.def * (1 - pen / 100));
    const armorRate = clamp(def / (def + DEF_K), 0, 0.6);
    base *= (1 - armorRate);
    // 范围倍率：最终伤害 ×N（只在多目标集群时；单目标不生效）
    const range = card.range > 0 && targetCount > 1 ? card.range : 0;
    if (range) base *= range;
    return { base, range, armorRate, pen };
}
function reduceByStatus(target, base) {
    // 格挡 / 偏斜：按次；优先状态，其次被动词条。
    const refs = lexRefs(target).filter(x => x.entry.hook === 'block' || x.entry.hook === 'deflect');
    if (!refs.length) return { base, name: '', pct: 0 };
    refs.sort((a, b) => (valueAt(b.entry, b.lv) - valueAt(a.entry, a.lv)));
    const ref = refs[0];
    const pct = clamp(num(valueAt(ref.entry, ref.lv)), 0, 100);
    const cut = base * pct / 100;
    // 状态按次消耗；被动常驻不消耗
    if (ref.item && ref.item.lexId) {
        ref.item.turns = Math.max(0, num(ref.item.turns) - 1);
        target.status = target.status.filter(x => x.turns > 0);
    }
    return { base: base - cut, name: ref.entry.name, pct, cut };
}

/* ============================ 效果 ============================ */

function applyHp(unit, delta) {
    if (!unit) return 0;
    const before = unit.hp.cur;
    unit.hp.cur = clamp(before + delta, 0, unit.hp.max);
    if (unit.hp.cur <= 0) kill(unit);
    return unit.hp.cur - before;
}
function applyShield(unit, amount) {
    const n = Math.max(0, Math.round(num(amount)));
    if (!n) return 0;
    unit.shield = Math.round(unit.shield + n);
    addStatus(unit, { id: 'shield', name: '护盾', turns: 2, t: 2 });
    return n;
}
function absorbShield(unit, dmg, ignorePct) {
    if (!unit || unit.shield <= 0 || dmg <= 0) return 0;
    const usable = unit.shield * (1 - clamp(num(ignorePct), 0, 100) / 100);
    const take = Math.min(Math.max(0, usable), dmg);
    unit.shield = Math.round(Math.max(0, unit.shield - take));
    return take;
}
function tryResist(st, target, actor) {
    const resist = num(target.attrs.con) * 0.02 + statMods(target).resist;
    const d20 = rngFor(st, 'resist:' + target.id + ':' + (st.beat + 1)).d20();
    return d20 + resist >= 12 + num(actor.level) * 0.3;
}
function applyStatusFromCard(st, actor, target, ref, turns) {
    const entry = ref.entry;
    if (!entry) return null;
    // 负面状态先过抵抗；自身/友方正面不过抵抗
    const neg = entry.sign === 'neg';
    if (neg && !tryResist(st, target, actor)) {
        pushLine(st, `${target.name}抵抗了【${entry.name}】`);
        return null;
    }
    const s = statusFromEntry(entry, ref.lv, turns || (entry.turns || {})[ref.lv] || 2);
    if (!s) return null;
    addStatus(target, s);
    pushLine(st, `${target.name}获得【${entry.name}】${s.turns}回合`);
    // 蚀海：除持续伤害外，附带一条随机的弱化负面，等级跟随蚀海。
    if (entry.hook === 'dot_pct') {
        const pool = LEXICON.filter(e => e.sign === 'neg'
            && ['check_down', 'hit_down', 'eva_down', 'resist_down'].includes(e.hook)
            && ref.lv >= e.lvMin && ref.lv <= e.lvMax);
        if (pool.length) {
            const pick = pool[Math.floor(rngFor(st, 'dot-debuff:' + target.id + ':' + st.beat).next() * pool.length)];
            const extra = statusFromEntry(pick, ref.lv, s.turns);
            if (extra) {
                addStatus(target, extra);
                pushLine(st, `${target.name}因【${entry.name}】附带【${pick.name}】${extra.turns}回合`);
            }
        }
    }
    return s;
}
function applyDirectEffect(st, actor, target, card, targets) {
    let healed = 0, shielded = 0;
    if (card.heal > 0) {
        const amount = Math.round(card.heal * (card.item ? 1 : 1));
        const real = applyHp(target, amount);
        healed += Math.max(0, real);
    }
    if (card.shield > 0) shielded += applyShield(target, Math.round(card.shield));
    card.lex.forEach(ref => {        if (!ref.entry) return;
        if (ref.entry.hook === 'heal') {
            const v = Math.round(target.hp.max * statusValue(ref.entry, ref.lv) / 100);
            healed += Math.max(0, applyHp(target, v));
        } else if (ref.entry.hook === 'shield') {
            shielded += applyShield(target, target.hp.max * statusValue(ref.entry, ref.lv) / 100);
        } else if (ref.entry.hook === 'sure_hit') {
            // 作为本次攻击附加，后面命中用
        } else if (['flat_dmg', 'true_dmg', 'armor_pen', 'ignore_shield'].includes(ref.entry.hook)) {
            // 攻击附加，由伤害阶段处理
        } else {
            applyStatusFromCard(st, actor, target, ref);
        }
    });
    return { healed, shielded };
}

/* ============================ 攻击 ============================ */

function coverFor(st, target, actor) {
    const allies = sideOf(st, target.side, true).filter(f => f !== target);
    let best = null, pct = 0;
    allies.forEach(f => {
        const ref = firstLex(f, 'cover');
        if (!ref) return;
        const v = num(valueAt(ref.entry, ref.lv));
        if (v > pct) { pct = v; best = f; }
    });
    return best ? { unit: best, pct: clamp(pct, 0, 100) } : null;
}

function attackOne(st, actor, target, card, targetCount) {
    const sure = hasLex(actor, 'sure_hit') || card.lex.some(x => x.entry && x.entry.hook === 'sure_hit');
    const hv = sure ? { d20: 0, total: 999, grade: { rate: 1, word: '必中' }, atkHit: actor.hit, defEva: 0 } : hitValue(st, actor, target, card);
    if (!sure && hv.grade.rate <= 0) {
        pushLine(st, `${actor.name}对${target.name}使用${card.name}［d20 ${hv.d20} + 命中 ${hv.atkHit} − 闪避 ${hv.defEva} = ${hv.total}，失手］`);
        pushEvent(st, {
            kind: 'miss', actorId: actor.id, actor: actor.name, targetId: target.id, target: target.name,
            skill: card.name, word: '失手', value: 0, d20: hv.d20, total: hv.total, grade: hv.grade,
        });
        return { dealt: 0, hit: false };
    }
    let totalDealt = 0;
    let last = null;
    for (let h = 0; h < card.hits; h++) {
        const d = damageBase(actor, target, card, hv.grade, targetCount);
        let base = d.base;
        // 据守：挡到自己下一次行动前
        if (target.guard > 0) {
            const cut = base * 0.5;
            base -= cut;
            pushEvent(st, {
                kind: 'defend-block', actorId: target.id, actor: target.name,
                targetId: actor.id, target: actor.name, skill: '据守', value: -Math.round(cut),
            });
        }
        // 受击侧：格挡/偏斜
        const red = reduceByStatus(target, base);
        base = Math.max(0, red.base);
        // 真实伤害不参与减免、不参与援护，最后单独加
        const trueDmg = lexSum(actor, 'true_dmg') + cardLexSum(card, 'true_dmg');
        base += trueDmg;
        base = Math.max(1, Math.round(base));
        // 援护：同侧有「援护」的友方替目标承担一部分
        const cov = coverFor(st, target, actor);
        let covered = 0;
        if (cov) {
            covered = Math.max(0, Math.round(base * cov.pct / 100));
            base -= covered;
            if (covered > 0) {
                applyHp(cov.unit, -covered);
                pushLine(st, `${cov.unit.name}［援护］替${target.name}承担 ${covered} 点`);
                pushEvent(st, {
                    kind: 'cover', actorId: cov.unit.id, actor: cov.unit.name,
                    targetId: target.id, target: target.name, skill: '援护', value: -covered,
                });
            }
        }
        const ignore = lexSum(actor, 'ignore_shield') + cardLexSum(card, 'ignore_shield');
        const absorbed = absorbShield(target, base, ignore);
        let real = applyHp(target, -(base - absorbed));
        totalDealt += Math.max(0, -real);
        last = { base, absorbed, real, d, red, trueDmg, covered };
        const shieldNote = absorbed ? `（护盾吸收 ${absorbed}）` : '';
        pushLine(st, `${actor.name}对${target.name}使用${card.name}［d20 ${hv.d20} + 命中 ${hv.atkHit} − 闪避 ${hv.defEva} = ${hv.total}，${hv.grade.word}］${target.name}受到−${Math.abs(real)}点伤害，剩余生命值${target.hp.cur}${shieldNote}`);
        pushEvent(st, {
            kind: 'hit', actorId: actor.id, actor: actor.name, targetId: target.id, target: target.name,
            skill: card.name, word: hv.grade.word, value: -Math.abs(real), crit: hv.grade.rate >= 2,
            d20: hv.d20, hitVal: hv.total, hitBase: hv.atkHit, eva: hv.defEva,
            grade: hv.grade, parts: { base: last.base, absorbed, trueDmg, covered, range: d.range }, shieldHit: absorbed,
        });
        if (!target.alive) break;
        // 反震
        const thornsPct = lexSum(target, 'thorns');
        if (thornsPct > 0) {
            const back = Math.max(1, Math.round(base * thornsPct / 100));
            applyHp(actor, -back);
            pushLine(st, `${target.name}［反震］${actor.name}受到−${back}点`);
            pushEvent(st, { kind: 'thorns', actorId: target.id, actor: target.name, targetId: actor.id, target: actor.name, skill: '反震', value: -back });
        }
    }
    // 命中后：反击
    const counter = firstLex(target, 'counter');
    if (counter && target.alive) {
        const dmg = num(valueAt(counter.entry, counter.lv));
        applyHp(actor, -dmg);
        pushLine(st, `${target.name}［反击］${actor.name}受到−${dmg}点`);
        pushEvent(st, { kind: 'counter', actorId: target.id, actor: target.name, targetId: actor.id, target: actor.name, skill: '反击', value: -dmg });
    }
    // 协同：同侧其他存活单位的 assist
    const helpers = sideOf(st, actor.side, true).filter(f => f !== actor);
    helpers.forEach(f => {
        const a = firstLex(f, 'assist');
        if (!a) return;
        const dmg = num(valueAt(a.entry, a.lv));
        applyHp(target, -dmg);
        pushLine(st, `${f.name}［协同］追加 ${dmg}`);
        pushEvent(st, { kind: 'assist', actorId: f.id, actor: f.name, targetId: target.id, target: target.name, skill: '协同', value: -dmg });
    });
    return { dealt: totalDealt, hit: true, last };
}

/* ============================ 防守词条 ============================ */

function contest(st, entry, itemLv, self, foe, salt) {
    const extra = itemLv >= 6 ? 5 : 0;
    const r = rngFor(st, 'contest:' + salt + ':' + self.id + ':' + foe.id);
    const a = r.d20() + num(self.attrs[entry.vs || entry.attr]) + extra;
    const b = r.d20() + num(foe.attrs[entry.vs || entry.attr]);
    return { pass: a >= b, mine: a, theirs: b, extra };
}
function guardBuffStatus(name, lv) {
    const map = {
        '坚固': 'FORTIFY',
        '闪避+': 'EVA_UP',
        '格挡': 'BLOCK',
        '偏斜': 'DEFLECT',
        '抵抗+': 'RESIST_UP',
    };
    const id = map[name];
    return id ? LEXICON_BY_ID.get(id) : null;
}
function preDefend(st, actor, target, card, isAttack) {
    // 只处理目标身上的防守词条；状态词条也包含。
    const refs = lexRefs(target);
    for (const ref of refs) {
        const e = ref.entry;
        if (!e) continue;
        if (isAttack && (e.hook === 'guard_shield' || e.hook === 'guard_heal')) {
            if (e.maxTrigger && num(ref.item.used) >= e.maxTrigger) continue;
            const c = contest(st, e, ref.lv, target, actor, 'guard');
            if (!c.pass) continue;
            ref.item.used = num(ref.item.used) + 1;
            const pct = num(valueAt(e, ref.lv));
            const amount = Math.round(target.hp.max * pct / 100);
            if (e.hook === 'guard_shield') applyShield(target, amount);
            else applyHp(target, amount);
            if (e.onGuardBuff) {
                const be = guardBuffStatus(e.onGuardBuff, ref.lv);
                if (be) addStatus(target, statusFromEntry(be, ref.lv, 2));
            }
            pushLine(st, `${target.name}以【${e.name}】挡下${actor.name}的${card.name}［对抗 ${c.mine}:${c.theirs}］`);
            pushEvent(st, {
                kind: 'guard', actorId: target.id, actor: target.name, targetId: actor.id, target: actor.name,
                skill: e.name, word: '挡下', value: 0, shield: e.hook === 'guard_shield' ? amount : 0,
                heal: e.hook === 'guard_heal' ? amount : 0, roll: c,
            });
            return { blocked: true, name: e.name };
        }
        if (isAttack && (e.hook === 'disrupt_attack' || e.hook === 'suppress_both')) {
            const c = contest(st, e, ref.lv, target, actor, 'interrupt');
            if (!c.pass) continue;
            const dmg = num(valueAt(e, ref.lv));
            applyHp(actor, -dmg);
            const miss = rngFor(st, 'miss:' + target.id + ':' + actor.id).next() < 0.5;
            pushLine(st, `${target.name}以【${e.name}】${miss ? '令攻击落空' : '干扰'}${actor.name}［对抗 ${c.mine}:${c.theirs}］，罚伤 ${dmg}`);
            pushEvent(st, {
                kind: 'interrupt', actorId: target.id, actor: target.name, targetId: actor.id,
                target: actor.name, skill: e.name, word: miss ? '攻击落空' : '干扰', value: -dmg, roll: c,
            });
            if (miss) return { blocked: true, name: e.name };
        }
        if (!isAttack && (e.hook === 'interrupt_action' || e.hook === 'suppress_both')) {
            const c = contest(st, e, ref.lv, target, actor, 'interrupt');
            if (!c.pass) continue;
            const dmg = num(valueAt(e, ref.lv));
            applyHp(actor, -dmg);
            pushLine(st, `${target.name}以【${e.name}】打断${actor.name}的${card.name}［对抗 ${c.mine}:${c.theirs}］，罚伤 ${dmg}`);
            pushEvent(st, {
                kind: 'interrupt', actorId: target.id, actor: target.name, targetId: actor.id,
                target: actor.name, skill: e.name, word: '动作被打断', value: -dmg, roll: c,
            });
            return { blocked: true, name: e.name };
        }
    }
    return null;
}

/* ============================ 出牌 ============================ */

export function playCard(st, actor, cardInput, targetIds) {
    if (!st || st.over) return { ok: false, reason: 'over' };
    const f = typeof actor === 'string' ? findFighter(st, actor) : actor;
    if (!f) return { ok: false, reason: 'no-actor' };
    if (currentFighter(st) !== f) return { ok: false, reason: 'not-active' };
    const card = normalizeCard(cardInput, f);
    if (!card) return { ok: false, reason: 'no-card' };
    const usable = cardUsable(st, f, card);
    if (!usable.ok) return { ok: false, reason: usable.reason, card: card.name };
    const slot = cardSlot(card);
    if ((slot === 'attack' && f.slots.attack) || (slot === 'action' && f.slots.action)) {
        return { ok: false, reason: 'slot-used' };
    }
    const targets = resolveTargets(st, f, card, targetIds);
    if (!targets.length && card.targetMode !== 'environment') return { ok: false, reason: 'no-target' };

    // 资源与冷却
    f.mp.cur = Math.max(0, f.mp.cur - card.cost.mp);
    f.sp.cur = Math.max(0, f.sp.cur - card.cost.sp);
    if (card.cd > 0) f.cd[card.name] = st.round + card.cd;
    f.uses[card.name] = num(f.uses[card.name]) + 1;
    if (card.item) st.itemUses.push(card.name);
    f.slots[slot] = true;
    st.beat += 1;
    st.actions += 1;
    f.turnCount += 1;

    if (card.kind === 'defend') {
        f.guard = 1;
        pushLine(st, `${f.name}据守［减伤五成］`);
        pushEvent(st, { kind: 'defend', actorId: f.id, actor: f.name, targetId: f.id, target: f.name, skill: card.name, word: '据守', value: 0 });
    } else if (card.kind === 'flee') {
        const ok = rngFor(st, 'flee:' + f.id).d20() + num(f.attrs.agi) > 12 + num(targets[0] && targets[0].attrs.agi);
        pushLine(st, `${f.name}试图脱离战场［敏捷对抗 ${ok ? '成功' : '失败'}］`);
        pushEvent(st, { kind: 'flee', actorId: f.id, actor: f.name, targetId: targets[0] ? targets[0].id : '', target: targets[0] ? targets[0].name : '', skill: card.name, word: ok ? '脱离成功' : '脱离失败', value: 0 });
        if (ok) finish(st, '撤离');
    } else {
        const isAttack = card.kind === 'atk' && (card.power > 0 || card.pct > 0 || card.basic);
        const beforeEvents = st.events.length;
        targets.forEach(target => {
            if (st.over) return;
            // 防守方对抗（攻击/动作）
            const pd = preDefend(st, f, target, card, isAttack);
            if (pd && pd.blocked) return;
            const direct = applyDirectEffect(st, f, target, card, targets);
            if (isAttack) {
                attackOne(st, f, target, card, targets.length);
            } else {
                pushLine(st, `${f.name}对${target.name}使用${card.name}［生效］`);
                pushEvent(st, {
                    kind: 'effect', actorId: f.id, actor: f.name, targetId: target.id, target: target.name,
                    skill: card.name, word: '生效', value: direct.healed, heal: direct.healed,
                    shield: direct.shielded, qty: targets.length,
                });
            }
        });
        if (st.events.length === beforeEvents) {
            pushLine(st, `${f.name}使用${card.name}［未产生效果］`);
            pushEvent(st, { kind: 'none', actorId: f.id, actor: f.name, skill: card.name, word: '未产生效果', value: 0 });
        }
    }
    checkEnd(st);
    // 两槽都用完 -> 自动下一位；否则保留给玩家选另一槽
    if (!st.over && f.slots.attack && f.slots.action) nextTurn(st);
    return { ok: true, card: card.name, slot, targets: targets.map(t => t.id), state: st };
}

/** 测试/UI 用：跳过当前单位剩余槽。 */
export function skipTurn(st) {
    if (!st || st.over) return st;
    const f = currentFighter(st);
    if (f) f.slots = { attack: true, action: true };
    nextTurn(st);
    return st;
}

/* ============================ AI ============================ */

function aiPick(st, f, slot) {
    const list = cardsOf(f).filter(c => cardSlot(c) === slot && cardUsable(st, f, c).ok);
    if (!list.length) return null;
    if (slot === 'attack') {
        list.sort((a, b) => (b.power + b.pct * 100) - (a.power + a.pct * 100));
        return list[0];
    }
    const heal = list.find(c => c.heal > 0 && f.hp.cur / f.hp.max < 0.5);
    if (heal) return heal;
    const buff = list.find(c => c.lex.some(x => x.entry && ['shield', 'fortify', 'block', 'deflect', 'cover'].includes(x.entry.hook)));
    return buff || list[0] || null;
}
/**
 * AI 选目标：队友优先集火；敌人优先打当前血量比例最低的我方。
 * 多目标牌仍交给引擎按集火/前排补齐，避免 AI 只打一个。
 */
function aiTargetIds(st, f, card) {
    if (!card || card.targetMode === 'self' || card.targetMode === 'environment') return [];
    if (card.targetMode === 'allEnemies' || card.targetMode === 'allAllies') return [];
    if (card.targetMode === 'twoEnemies' || card.targetMode === 'threeEnemies') return [];
    const ally = card.targetMode === 'ally';
    if (ally) {
        const list = sideOf(st, f.side, true).filter(x => x !== f);
        const target = list.sort((a, b) => (a.hp.cur / a.hp.max) - (b.hp.cur / b.hp.max))[0];
        return target ? [target.id] : [];
    }
    const list = sideOf(st, f.side === 'ally' ? 'enemy' : 'ally', true);
    if (f.side === 'ally' && st.focusFire) {
        const focused = list.find(x => x.id === st.focusFire);
        if (focused) return [focused.id];
    }
    const target = list.sort((a, b) => (a.hp.cur / a.hp.max) - (b.hp.cur / b.hp.max))[0];
    return target ? [target.id] : [];
}
export function autoAct(st) {
    const f = currentFighter(st);
    if (!f) return { ok: false, reason: 'no-actor' };
    for (const slot of ['attack', 'action']) {
        if (slot === 'attack' && f.slots.attack) continue;
        if (slot === 'action' && f.slots.action) continue;
        const c = aiPick(st, f, slot);
        if (!c) continue;
        return playCard(st, f, c, aiTargetIds(st, f, c));
    }
    skipTurn(st);
    return { ok: true, skipped: true };
}

export function runAuto(st, maxActions = 100) {
    let n = 0;
    while (!st.over && n++ < maxActions) {
        autoAct(st);
    }
    return st;
}

/* ============================ 结束 ============================ */

export function finish(st, outcome) {
    if (!st || st.over) return st;
    st.over = true;
    st.phase = 'over';
    st.outcome = outcome || '战斗结束';
    pushLine(st, '战斗结果:');
    pushLine(st, st.outcome);
    pushEvent(st, { kind: 'over', outcome: st.outcome });
    return st;
}
export function checkEnd(st) {
    if (!st || st.over) return true;
    const enemies = (st.enemies || []).some(f => f && f.alive);
    const allies = (st.allies || []).some(f => f && f.alive);
    if (!enemies) finish(st, '敌方全灭');
    else if (!allies) finish(st, '我方全灭');
    return st.over;
}

export function report(st) {
    if (!st) return '';
    return (st.lines || []).join('\n');
}

/* ============================ 对外 ============================ */

export default {
    V7_VERSION, GRADES, FRONT_LIMIT, DEF_K,
    createFighter, createBattle, allFighters, sideOf, findFighter, currentFighter,
    beginRound, endTurn, skipTurn, currentOrderInfo, cardsOf, playCard,
    autoAct, runAuto, finish, checkEnd, report,
    lexRefs, attrBonus, statMods,
};
