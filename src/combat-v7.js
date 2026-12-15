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
 * 光环 / 领域（docs/战斗词条表.md §7）：
 *   光环状态「不按回合计时」，只认载体是否有效（§7.10）。载体失效（施法者倒下 /
 *   装备卸下）当场移除该 auraId 的全部状态并写一行战报。
 *
 * 边界：纯计算，不碰 DOM / MVU / AI。结果通过 events + lines 返回。
 */

import { LEXICON, LEXICON_BY_ID, resolveLexRef, valueAt, usableAt } from './lexicon_data.js';
import {
    TIER_COEF as CORE_TIER_COEF, poolsFor, attrReduceRate, armorReduceRate,
} from './core_numbers.js';

export const V7_VERSION = '1.0';
export const BEATS_PER_ROUND = 1;       // v7：一个单位一回合只行动一次
export const FRONT_LIMIT = 3;            // 单体技能只够得到前 3 名存活
export const DEF_K = 2000;

/**
 * 评级表 —— 照卡内《战斗协议》「评级(按总值)」逐档对齐：
 *   ≥30 超暴击 2.0 ｜ ≥25 强暴击 1.6 ｜ ≥20 暴击 1.3 ｜ 11-19 有效 1.0
 *   ｜ 8-10 勉强 0.8 ｜ 4-7 擦伤 0.3 ｜ ≤3 失手 0
 * （2026-12-14 修正：原表 ≥25 是 1.5「重击」、8-10 是 0.6「擦伤」、4-7 是 0.4，与协议不符。）
 */
export const GRADES = [
    { min: 30, rate: 2.0, word: '超暴击' },
    { min: 25, rate: 1.6, word: '强暴击' },
    { min: 20, rate: 1.3, word: '暴击' },
    { min: 11, rate: 1.0, word: '有效' },
    { min: 8, rate: 0.8, word: '勉强' },
    { min: 4, rate: 0.3, word: '擦伤' },
];

const ATTRS = ['str', 'agi', 'con', 'int', 'spi'];
const ATTR_CN = { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神' };
const ELEM = { str: '灼热', agi: '锐风', con: '磐岩', int: '冰冷', spi: '幽冥' };
const RANGE_CAP = { 普通: 2, 优良: 3, 稀有: 4, 史诗: 5, 传说: 6, 神话: 8 };

/**
 * 属性键归一：词条表（lexicon_data）用 **per** 表示精神，引擎五维用 **spi**
 * （与角色快照 / UI 的五维一致）。两边必须认成同一个属性，否则 8 条精神词条
 * （6 条对抗 + 检定+/检定−）会静默取不到属性值——对抗变成纯掷骰、检定加值恒为 0。
 */
function attrKey(k) { return String(k || '') === 'per' ? 'spi' : String(k || ''); }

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
    const src = a || {};
    const out = {};
    ATTRS.forEach(k => { out[k] = num(src[k] ?? src[ATTR_CN[k]]); });
    // 词条表用 per 表示精神；角色快照 / 卡面也可能直接写 per
    out.spi = num(src.spi ?? src.per ?? src[ATTR_CN.spi]);
    return out;
}
function pool(v, fallback) {
    const n = num(v, NaN);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : Math.floor(fallback);
}
function normalizeLex(list) {
    return (Array.isArray(list) ? list : []).flatMap(x => {
        const ref = resolveLexRef(x);
        if (!ref) return [];
        const turns = Number(x?.turns);
        const target = x && x.target ? String(x.target) : '';
        return [{ ...ref, used: Math.max(0, Math.round(num(x?.used))),
            ...(target ? { target } : {}),
            turns: Number.isFinite(turns) && turns >= 1 ? Math.round(turns) : undefined }];
    });
}

export const DOMAIN_LV = { '领域': 4, '法则': 5, '权柄': 6 };
/** 装备光环等级按武器品质取（§7.5）：史诗 1 / 传说 2 / 神话 3。 */
export const EQUIP_AURA_LV = { '史诗': 1, '传说': 2, '神话': 3 };

/**
 * 装备光环词条归一化（§7.1 §7.4 §7.5 §7.10）。
 * 硬限制：只有「自身有 1–3 级版本」（起始等级 ≤ 3）的词条能转装备光环，
 * 所以断江 / 乱星 / 镇天 / 真实伤害 / 忽盾 / 绝对命中永远进不了武器光环。
 * 不合规矩的条目直接丢掉，不报错——生成侧该拦，引擎只保证不结算出逆天光环。
 */
function normalizeAuraLex(list) {
    return (Array.isArray(list) ? list : []).map(x => {
        if (typeof x === 'string') return { id: x, lv: 1, src: '' };
        return {
            id: String(x && (x.id || x.name) || ''),
            lv: clamp(Math.round(num(x && x.lv, 1)), 1, 3),
            src: String(x && (x.src || x.from || x.equip) || ''),
        };
    }).filter(x => {
        const entry = LEXICON_BY_ID.get(x.id);
        return !!entry && entry.lvMin <= 3;
    });
}
function tierIndex(level) {
    return clamp(Math.ceil(num(level, 1) / 4) - 1, 0, 6);
}
/** 战斗层级系数：与 core_numbers.TIER_COEF 同一张表（单源）。 */
function tierCoef(level) { return CORE_TIER_COEF[tierIndex(level)] || CORE_TIER_COEF[0]; }

// MVU 的原始技能只有标签，测试台技能则已经带有结构化 domain。
function prepareSkill(skill) {
    if (!skill || typeof skill !== 'object') return skill;
    const tags = (Array.isArray(skill.tags) ? skill.tags : [skill.tags]).join(' ');
    const kind = tags.match(/(?:特性\s*[:：]\s*|^|[［\[\s])(领域|法则|权柄)(?=$|[］\]\s])/u)?.[1];
    if (skill.domain || !kind || /被动/.test(skill.type || '')) return skill;
    const entries = normalizeLex(skill.lex).map(({id,lv})=>({id,lv}));
    if (!entries.length) return skill;
    return { ...skill, kind: skill.kind || 'act', target: skill.target || '全体友方',
        domain: { kind, name: skill.name, lv: DOMAIN_LV[kind], entries } };
}

export function createFighter(spec = {}) {
    const level = clamp(Math.round(num(spec.level, 1)), 1, 99);
    // HP / MP / SP 上限：调用方给了就用给的；没给才照《角色生成》换算
    // （HP = 体质×100×HP乘数 + 五维总和；MP = (智+精)×50×MP/SP乘数；SP = (力+敏)×50×MP/SP乘数）。
    // 旧兜底是 100×层级系数 —— 那是伤害缩放系数，不是资源乘数，且漏了五维总和。
    const auto = poolsFor(normAttrs(spec.attrs), level);
    const hpMax = pool(spec.hp && spec.hp.max, auto.hp);
    const mpMax = pool(spec.mp && spec.mp.max, auto.mp);
    const spMax = pool(spec.sp && spec.sp.max, auto.sp);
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
        lex: normalizeLex([...(Array.isArray(spec.lex)?spec.lex:[]), ...(Array.isArray(spec.skills)?spec.skills:[]).filter(s=>s?.passive && !s.craftOnly).flatMap(s=>s.lex || [])]),
        // 装备光环（§7.1）：只有武器能带，拿在身上就生效、无需释放。
        // 每条记 src（装备实例名），auraId = 持有者 + 装备实例 + 词条位。
        auraLex: normalizeAuraLex(spec.auraLex),
        status: [],
        skills: Array.isArray(spec.skills) ? spec.skills.filter(s=>!s?.passive && !s?.craftOnly).map(prepareSkill) : [],
        items: Array.isArray(spec.items) ? spec.items.slice() : [],
        // 单位来源标记（v2.17）：卡内队友 / AI 临时友方。
        // 收战只写主角一个人，UI 也要靠它区分「卡里的人」和「AI 现编的人」。
        boss: spec.boss === true || spec.isBoss === true,
        fromCard: spec.fromCard === true,
        fromAI: spec.fromAI === true,
        cd: {},
        uses: {},
        alive: true,
        slots: { attack: false, action: false },
        guard: 0,
        turnCount: 0,
        // 敌方意图（每回合开始由 refreshIntents 填）：确定的攻击牌预告
        intent: '',
        intentKind: 'idle',
        intentCard: '',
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
        if (entry && usableAt(entry, item.lv)) out.push({ entry, lv: item.lv, item });
    });
    (unit && unit.status || []).forEach(s => {
        if (!s || !s.lexId) return;
        const entry = LEXICON_BY_ID.get(s.lexId);
        const lv = s.lv || 1;
        if (entry && usableAt(entry, lv)) out.push({ entry, lv, item: s });
    });
    return out;
}
/** 词条数值：优先用正文里写出的绝对值，缺省才按等级查表。 */
function refValue(ref) {
    if (!ref) return 0;
    const raw = ref.value != null ? ref.value : (ref.item && ref.item.value);
    const explicit = Number(raw);
    if (raw != null && raw !== '' && Number.isFinite(explicit)) return explicit;
    return num(valueAt(ref.entry, ref.lv));
}
function lexValues(unit, hook) {
    return lexRefs(unit).filter(x => x.entry.hook === hook);
}
function lexSum(unit, hook) {
    return lexValues(unit, hook).reduce((a, x) => a + refValue(x), 0);
}
function attrBonus(unit, attr) {
    const key = attrKey(attr);
    return lexRefs(unit).reduce((a, x) => {
        if (x.entry.hook !== 'check_up' && x.entry.hook !== 'check_down') return a;
        if (attrKey(x.entry.attr) !== key) return a;
        const v = refValue(x);
        return a + (x.entry.hook === 'check_down' ? -v : v);
    }, 0);
}
function statusAttrBonus(unit, attr) {
    const key = attrKey(attr);
    const alt = key === 'spi' ? 'per' : key;      // 状态里可能还留着 per 写法
    return (unit && unit.status || []).reduce((a, s) => {
        if (!s || !s.attr) return a;
        return a + num(s.attr[key] ?? s.attr[alt]);
    }, 0);
}
function statMods(unit) {
    const out = { hit: 0, eva: 0, init: 0, resist: 0, dmgIn: 0 };
    lexRefs(unit).forEach(ref => {
        const entry = ref.entry;
        const v = refValue(ref);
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
    const costMp = c.item && kind==='heal' ? 0 : Number(c.mp != null ? c.mp : (costRaw && typeof costRaw === 'object' ? costRaw.mp : costRaw)) || 0;
    const costSp = Number(c.sp != null ? c.sp : (costRaw && typeof costRaw === 'object' ? costRaw.sp : 0)) || 0;
    return {
        ...c,
        name,
        kind,
        speed: c.speed || c.costSlot || (kind === 'atk' ? 'attack' : 'action'),
        power: num(c.power || (c.base && c.base.power)),
        absoluteDamage: Math.max(0, num(c.absoluteDamage)),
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
        auras: [],
        // 我方战果统计（结算面板用）：造成/承受/治疗/命中数/出手数/最重一击/出牌数
        stat: { dealt: 0, taken: 0, heal: 0, hit: 0, all: 0, best: 0, acts: 0 },
        over: false,
        outcome: '',
        startedAt: Date.now(),
        focusFire: opts.focusFire || '',
        // 队友 id → 指定支援目标 id（原型 S.support）；空对象表示没人被指定
        support: (opts.support && typeof opts.support === 'object') ? { ...opts.support } : {},
        tactic: opts.tactic || 'focus',
        rngSeed: seed,
    };
    // 装备光环：拿在身上就生效，无需释放（§7.1）。开战即挂到同侧全体。
    allFighters(st).forEach(f => {
        (f.auraLex || []).forEach((x, i) => {
            applyAura(st, {
                kind: 'equip',
                ownerId: f.id,
                source: x.src || '武器',
                name: (x.src || '武器') + '的光环',
                auraId: ['equip', f.id, x.src || '', x.id, i].join(':'),
                entries: [{ id: x.id, lv: x.lv }],
            });
        });
    });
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

/* ============================ 统计（我方战果） ============================ */

function statOf(st) {
    if (!st.stat) st.stat = { dealt: 0, taken: 0, heal: 0, hit: 0, all: 0, best: 0, acts: 0 };
    return st.stat;
}
/** 一次攻击检定（命中或失手都算一次出手）。 */
function statSwing(st, actor, hit) {
    if (!actor || actor.side !== 'ally') return;
    const s = statOf(st);
    s.all += 1;
    if (hit) s.hit += 1;
}
/** 一笔伤害：按「谁造成 / 谁承受」分别计入我方战果。 */
function statDamage(st, actor, target, dmg) {
    const n = Math.max(0, Math.round(num(dmg)));
    if (!n) return;
    const s = statOf(st);
    if (actor && actor.side === 'ally') {
        s.dealt += n;
        if (n > s.best) s.best = n;
    }
    if (target && target.side === 'ally') s.taken += n;
}
function statHeal(st, target, amount) {
    if (!target || target.side !== 'ally') return;
    statOf(st).heal += Math.max(0, Math.round(num(amount)));
}
function statAct(st, actor) {
    if (!actor || actor.side !== 'ally') return;
    statOf(st).acts += 1;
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
        case 'check_up': case 'check_down': s.attr = { [attrKey(entry.attr)]: entry.hook === 'check_down' ? -v : v }; break;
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
    // 光环状态不按回合计时（§7.10）：turns 恒为 Infinity，载体失效才移除。
    const isAura = s.aura === true;
    const turns = isAura ? Infinity : Math.max(1, Math.round(num(s.turns ?? s.t, 1)));
    const old = unit.status.find(x => x.id === s.id);
    if (old) {
        // 同名取更高等级；持续时间取较长者；不叠加
        if (s.lv > old.lv) {
            Object.assign(old, s, { turns: isAura ? Infinity : Math.max(turns, old.turns || 0) });
        } else if (!old.aura) {
            old.turns = Math.max(old.turns || 0, turns);
            old.t = old.turns;
        }
        return old;
    }
    const item = Object.assign({}, s, { turns, t: turns });
    unit.status.push(item);
    return item;
}
/** 普通驱散：光环驱不掉（§7.10 第 2 条）。 */
function removeStatus(unit, id) {
    if (!unit) return;
    unit.status = unit.status.filter(s => s.id !== id || s.aura);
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
        // 光环状态两者都不扣：只认载体（§7.10 第 1 条）。
        if (!s.perHit && !s.aura) s.turns = Math.max(0, num(s.turns) - 1);
    });
    unit.status = unit.status.filter(s => s.aura || s.turns > 0);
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

/* ============================ 光环 / 领域（§7） ============================ */

/**
 * 挂一个光环：把 entries 作为状态挂到受益单位，每条记 auraId（§7.9 ①）。
 * 受益范围 = 持有者同侧的全体存活单位（装备光环与技能光环都是「全体生效」）。
 * 光环状态不按回合计时，载体失效才移除。
 */
export function applyAura(st, opts = {}) {
    if (!st) return null;
    const owner = findFighter(st, opts.ownerId);
    if (!owner) return null;
    const entries = normalizeLex(opts.entries).map(x => {
        const e = LEXICON_BY_ID.get(x && x.id);
        return e ? { entry: e, lv: clamp(Math.round(num(x.lv, 1)), 1, 6) } : null;
    }).filter(Boolean);
    if (!entries.length) return null;
    const kind = opts.kind === 'equip' ? 'equip' : 'skill';
    const source = String(opts.source || '');
    const auraId = String(opts.auraId
        || [kind, owner.id, source, entries.map(x => x.entry.id).join('+')].join(':'));
    // 同一 auraId 重复施放：先摘掉旧的，避免同名状态叠两层
    if ((st.auras || []).some(a => a.auraId === auraId)) removeAura(st, auraId, true);
    const aura = {
        auraId,
        kind,
        ownerId: owner.id,
        ownerName: owner.name,
        name: String(opts.name || (kind === 'equip' ? (source || '装备') + '的光环' : '领域')),
        source,
        side: owner.side,
        entries: entries.map(x => ({ id: x.entry.id, lv: x.lv })),
    };
    const beneficiaries = sideOf(st, owner.side, true);
    beneficiaries.forEach(u => {
        aura.entries.forEach(({ id, lv }) => {
            const s = statusFromEntry(LEXICON_BY_ID.get(id), lv, 1);
            if (!s) return;
            s.aura = true;
            s.auraId = auraId;
            addStatus(u, s);
        });
    });
    if (!Array.isArray(st.auras)) st.auras = [];
    st.auras.push(aura);
    pushLine(st, kind === 'equip'
        ? `${aura.name}生效，${beneficiaries.length}名友方获得光环`
        : `${owner.name}展开【${aura.name}】，${beneficiaries.length}名友方获得光环`);
    pushEvent(st, {
        kind: 'aura', auraId, name: aura.name, ownerId: owner.id, owner: owner.name,
        side: owner.side, count: beneficiaries.length, auraKind: kind,
    });
    return aura;
}

/** 摘掉一个光环：移除该 auraId 的全部状态（§7.9 ③）。 */
export function removeAura(st, auraId, silent) {
    if (!st || !auraId) return false;
    const aura = (st.auras || []).find(a => a.auraId === auraId);
    allFighters(st).forEach(f => {
        f.status = (f.status || []).filter(s => s.auraId !== auraId);
    });
    st.auras = (st.auras || []).filter(a => a.auraId !== auraId);
    // 同名光环只显示最高级。原载体消失时，从仍在场的载体恢复被覆盖的词条。
    if (aura) {
        const affected = new Set(aura.entries.map(x => x.id));
        for (const other of st.auras) {
            if (other.side !== aura.side || !findFighter(st, other.ownerId)?.alive) continue;
            for (const { id, lv } of other.entries) {
                if (!affected.has(id)) continue;
                for (const unit of sideOf(st, other.side, true)) {
                    if (unit.status.some(s => s.aura && s.lexId === id && s.lv >= lv)) continue;
                    const status = statusFromEntry(LEXICON_BY_ID.get(id), lv, 1);
                    if (status) addStatus(unit, { ...status, aura: true, auraId: other.auraId });
                }
            }
        }
    }
    if (aura && !silent) {
        const reason = aura.kind === 'equip' ? '装备已卸下' : '施法者倒下';
        pushLine(st, `${aura.name} 消散 —— ${reason}`);
        pushEvent(st, { kind: 'aura-end', auraId, name: aura.name, ownerId: aura.ownerId, owner: aura.ownerName, reason });
    }
    return !!aura;
}

/**
 * 载体检查（§7.9 ③）：每击开始前 + 每回合开始调用。
 * 技能光环要求施法者存活且在場；装备光环要求持有者存活且装备未卸下。
 * @returns {number} 本次移除的光环数
 */
export function checkAuras(st) {
    if (!st || !Array.isArray(st.auras) || !st.auras.length) return 0;
    const dead = st.auras.filter(a => {
        const owner = findFighter(st, a.ownerId);
        if (!owner || !owner.alive) return true;
        if (a.kind === 'equip' && owner.auraOff === true) return true;
        return false;
    });
    dead.forEach(a => removeAura(st, a.auraId, false));
    return dead.length;
}

/** 领域技能识别：领域 / 法则 / 权柄（§7.1 §7.7）。 */
function domainSpecOf(card) {
    if (!card) return null;
    const d = card.domain;
    if (!d) return null;
    const kindName = (typeof d === 'object' && d.kind) ? String(d.kind)
        : String(card.domainKind || card.domainName || '').replace(/·.*$/, '');
    const lv = (typeof d === 'object' && d.lv != null) ? clamp(Math.round(num(d.lv, 4)), 1, 6)
        : (DOMAIN_LV[kindName] || 4);
    const entries = (typeof d === 'object' && Array.isArray(d.entries) && d.entries.length)
        ? d.entries
        : (card.lex || []).map(x => ({ id: x.id, lv }));
    const name = (typeof d === 'object' && d.name) ? String(d.name)
        : String(card.name || '领域');
    if (!entries.length) return null;
    return { name, kindName: DOMAIN_LV[kindName] ? kindName : '领域', lv, entries };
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
    // §9 ⓪：回合开始先检查所有光环载体是否有效，失效的当场移除
    checkAuras(st);
    allFighters(st, true).forEach(f => tickStatus(st, f));
    st.order = orderRound(st);
    // 敌方意图每回合重算；放在 tickStatus 之后，状态变化会影响牌的可用性
    refreshIntents(st);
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

/** 牌本身能不能用（资源 / 冷却 / 次数），与「是不是当前行动者」无关。算敌方意图时要用。 */
function cardPlayable(st, unit, card) {
    if (!unit || !card) return { ok: false, reason: '无牌' };
    if (card.uses > 0 && num(unit.uses[card.name]) >= card.uses) return { ok: false, reason: '本场次数已用完' };
    if (card.cd > 0 && num(unit.cd[card.name]) > st.round) return { ok: false, reason: '冷却中' };
    if (unit.mp.cur < card.cost.mp) return { ok: false, reason: 'MP 不足' };
    if (unit.sp.cur < card.cost.sp) return { ok: false, reason: 'SP 不足' };
    return { ok: true };
}

function cardUsable(st, unit, card) {
    const playable = cardPlayable(st, unit, card);
    if (!playable.ok) return playable;
    if (!canUseSlot(st, unit, cardSlot(card))) return { ok: false, reason: '本回合该槽已用' };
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
    const key = attrKey(card.attr || (card.dmgType === '能量' ? 'int'
        : card.dmgType === '精神' ? 'spi' : 'str'));
    return num(f.attrs[key]) + attrBonus(f, key) + statusAttrBonus(f, key);
}
/** 最终属性（基础 + 词条检定加成 + 状态加成）。减伤口径里的「最终体质 / 最终精神」用它。 */
function finalAttr(f, key) {
    const k = attrKey(key);
    return num(f && f.attrs && f.attrs[k]) + attrBonus(f, k) + statusAttrBonus(f, k);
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
        return a + refValue(x);
    }, 0);
}
function damageBase(actor, target, card, grade, targetCount) {
    const attr = attrOf(actor, card);
    const coef = tierCoef(actor.level);
    // ③ 技能：属性 × 属性乘数(10) × 层级系数 + 威力 + 武器攻击
    //    消耗品：效果行里写出的绝对值是基础伤害，不再叠属性/威力/武器攻击。
    let base = card.absoluteDamage > 0
        ? card.absoluteDamage
        : attr * 10 * coef + card.power + actor.atk;
    base *= Math.max(0.01, card.pct || 1);
    base *= grade.rate;
    // ④ 攻方/守方的增伤和减伤
    base *= (1 - clamp(statMods(target).dmgIn, 0, 95) / 100);
    base += lexSum(actor, 'flat_dmg') + cardLexSum(card, 'flat_dmg');
    // ⑤ 破甲 → 护甲减免（防御 / (防御 + 2000)，协议没有上限夹）
    const pen = clamp(lexSum(actor, 'armor_pen') + cardLexSum(card, 'armor_pen'), 0, 100);
    const def = Math.max(0, target.def * (1 - pen / 100));
    const armorRate = armorReduceRate(def);
    base *= (1 - armorRate);
    // ⑥ 抗性减免（属性减免）：物理 = 最终体质×0.25%，能量 = 最终精神×0.4%，
    //    精神 = 最终精神×0.8%，真实伤害不在这里（它独立追加）。
    const resistRate = resistReduceRate(target, card);
    base *= (1 - resistRate);
    // 范围倍率：最终伤害 ×N（只在多目标集群时；单目标不生效）
    const range = card.range > 0 && targetCount > 1 ? card.range : 0;
    if (range) base *= range;
    return { base, range, armorRate, pen, resistRate };
}
/**
 * 属性减免率。读目标的「最终体质 / 最终精神」（含词条与状态加成）。
 * 真实伤害与没写伤害类型的招式返回 0。
 */
function resistReduceRate(target, card) {
    const type = card && card.dmgType;
    if (!type) return 0;
    const probe = { attrs: {} };
    ATTRS.forEach(k => { probe.attrs[k] = finalAttr(target, k); });
    return attrReduceRate(type, probe);
}
function reduceByStatus(target, base) {
    // 格挡 / 偏斜：按次；优先状态，其次被动词条。
    const refs = lexRefs(target).filter(x => x.entry.hook === 'block' || x.entry.hook === 'deflect');
    if (!refs.length) return { base, name: '', pct: 0 };
    refs.sort((a, b) => (valueAt(b.entry, b.lv) - valueAt(a.entry, a.lv)));
    const ref = refs[0];
    const pct = clamp(num(valueAt(ref.entry, ref.lv)), 0, 100);
    const cut = base * pct / 100;
    // 状态按次消耗；被动常驻与光环都不消耗（光环只认载体，§7.10 第 1 条）
    if (ref.item && ref.item.lexId && !ref.item.aura) {
        ref.item.turns = Math.max(0, num(ref.item.turns) - 1);
        target.status = target.status.filter(x => x.aura || x.turns > 0);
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
    const s = statusFromEntry(entry, ref.lv, turns || ref.turns || (entry.turns || {})[ref.lv] || 2);
    if (!s) return null;
    addStatus(target, s);
    pushLine(st, `${target.name}${neg ? '被施加' : '获得'}【${entry.name}】${s.turns}回合`);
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
function applyDirectEffect(st, actor, target, card, targets, includeSelf = false) {
    let healed = 0, shielded = 0;
    if (card.item && card.kind==='heal' && card.mp>0) target.mp.cur = Math.min(target.mp.max, target.mp.cur + Number(card.mp));
    if (card.heal > 0) {
        const amount = Math.round(card.heal * (card.item ? 1 : 1));
        const real = applyHp(target, amount);
        healed += Math.max(0, real);
    }
    if (card.shield > 0) shielded += applyShield(target, Math.round(card.shield));
    card.lex.forEach(ref => {        if (!ref.entry) return;
        if (ref.target === '自身' && !includeSelf) return;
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
    statHeal(st, target, healed);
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
    // §7.9 ③：每击开始前检查光环载体，失效的当场移除
    checkAuras(st);
    const sure = hasLex(actor, 'sure_hit') || card.lex.some(x => x.entry && x.entry.hook === 'sure_hit');
    const hv = sure ? { d20: 0, total: 999, grade: { rate: 1, word: '必中' }, atkHit: actor.hit, defEva: 0 } : hitValue(st, actor, target, card);
    if (!sure && hv.grade.rate <= 0) {
        statSwing(st, actor, false);
        pushLine(st, `${actor.name}对${target.name}使用${card.name}［d20 ${hv.d20} + 命中 ${hv.atkHit} − 闪避 ${hv.defEva} = ${hv.total}，失手］`);
        pushEvent(st, {
            kind: 'miss', actorId: actor.id, actor: actor.name, targetId: target.id, target: target.name,
            skill: card.name, word: '失手', value: 0, d20: hv.d20, total: hv.total, grade: hv.grade,
        });
        return { dealt: 0, hit: false };
    }
    statSwing(st, actor, true);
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
                statDamage(st, actor, cov.unit, covered);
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
        statDamage(st, actor, target, Math.abs(real));
        last = { base, absorbed, real, d, red, trueDmg, covered };
        const shieldNote = absorbed ? `（护盾吸收 ${absorbed}）` : '';
        pushLine(st, `${actor.name}对${target.name}使用${card.name}［d20 ${hv.d20} + 命中 ${hv.atkHit} − 闪避 ${hv.defEva} = ${hv.total}，${hv.grade.word}］${target.name}受到−${Math.abs(real)}点伤害，剩余生命值${target.hp.cur}${shieldNote}`);
        pushEvent(st, {
            kind: 'hit', actorId: actor.id, actor: actor.name, targetId: target.id, target: target.name,
            skill: card.name, word: hv.grade.word, value: -Math.abs(real), crit: hv.grade.rate >= 1.3,
            d20: hv.d20, hitVal: hv.total, hitBase: hv.atkHit, eva: hv.defEva,
            mitigation: red.cut > 0 ? red.name : '', mitigated: Math.round(red.cut || 0),
            grade: hv.grade, parts: { base: last.base, absorbed, trueDmg, covered, range: d.range }, shieldHit: absorbed,
        });
        if (!target.alive) break;
        // 反震
        const thornsPct = lexSum(target, 'thorns');
        if (thornsPct > 0) {
            const back = Math.max(1, Math.round(base * thornsPct / 100));
            applyHp(actor, -back);
            statDamage(st, target, actor, back);
            pushLine(st, `${target.name}［反震］${actor.name}受到−${back}点`);
            pushEvent(st, { kind: 'thorns', actorId: target.id, actor: target.name, targetId: actor.id, target: actor.name, skill: '反震', value: -back });
        }
    }
    // 命中后：反击
    const counter = firstLex(target, 'counter');
    if (counter && target.alive) {
        const dmg = num(valueAt(counter.entry, counter.lv));
        applyHp(actor, -dmg);
        statDamage(st, target, actor, dmg);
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
        statDamage(st, f, target, dmg);
        pushLine(st, `${f.name}［协同］追加 ${dmg}`);
        pushEvent(st, { kind: 'assist', actorId: f.id, actor: f.name, targetId: target.id, target: target.name, skill: '协同', value: -dmg });
    });
    return { dealt: totalDealt, hit: true, last };
}

/* ============================ 防守词条 ============================ */

function contest(st, entry, itemLv, self, foe, salt) {
    const extra = itemLv >= 6 ? 5 : 0;
    const key = attrKey(entry.vs || entry.attr);
    const r = rngFor(st, 'contest:' + salt + ':' + self.id + ':' + foe.id);
    const a = r.d20() + num(self.attrs[key]) + extra;
    const b = r.d20() + num(foe.attrs[key]);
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
    // 领域 / 法则 / 权柄：每角色同时只能存在 1 个（§7.7）。已有**别的**领域时直接拒绝，不提供替换；
    // 同一个领域重复施放按刷新处理（§7.7「升级是原地升阶，不是新增」）。
    const domain = domainSpecOf(card);
    let domainAuraId = '';
    if (domain) {
        domainAuraId = ['skill', f.id, card.name, domain.entries.map(x => String(x.id)).join('+')].join(':');
        const mine = (st.auras || []).filter(a => a.kind === 'skill' && a.ownerId === f.id);
        const clash = mine.find(a => a.auraId !== domainAuraId);
        if (clash) {
            return { ok: false, reason: '已有领域', card: card.name, aura: clash.name };
        }
    }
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
    if (card.item && f === (st.allies.find(a=>a.id==='hero') || st.allies[0])) st.itemUses.push(card.name);
    f.slots[slot] = true;
    st.beat += 1;
    st.actions += 1;
    f.turnCount += 1;
    statAct(st, f);

    // 领域技能：施放即把词条挂成全体光环（§7.9 ①），不按回合计时
    if (domain) {
        applyAura(st, {
            kind: 'skill',
            ownerId: f.id,
            name: domain.name,
            source: card.name,
            auraId: domainAuraId,
            entries: domain.entries,
        });
    }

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
        const isAttack = card.kind === 'atk'
            && (card.power > 0 || card.pct > 0 || card.basic || card.absoluteDamage > 0);
        const beforeEvents = st.events.length;
        // 自身效果只结算一次，不跟着每个敌方目标重复；敌方目标上的获得/施加才走 target。
        const selfLex = (card.lex || []).filter(x => x.target === '自身');
        if (selfLex.length) {
            applyDirectEffect(st, f, f, { ...card, lex: selfLex, heal: 0, shield: 0, mp: 0 }, [f], true);
        }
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
    // §9 ⑫：死者是光环载体时立即移除该光环
    checkAuras(st);
    // 两槽都用完 -> 自动下一位；否则保留给玩家选另一槽
    if (!st.over && f.slots.attack && f.slots.action) nextTurn(st);
    return { ok: true, card: card.name, slot, targets: targets.map(t => t.id), state: st, aura: domain ? domain.name : '' };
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
    const list = cardsOf(f).filter(c => cardSlot(c) === slot && cardPlayable(st, f, c).ok);
    if (!list.length) return null;
    if (slot === 'attack') {
        // 意图是确定的预告：预告的牌还可用就严格按预告出；
        // 预告失效（被断江/乱星挡掉、资源不够、冷却中）才按威力重新挑。
        if (f.intentCard) {
            const want = list.find(c => c.name === f.intentCard);
            if (want) return want;
        }
        list.sort((a, b) => (b.power + b.pct * 100) - (a.power + a.pct * 100));
        return list[0];
    }
    // 动作槽：满血不浪费治疗；同名状态还长着（>1 回合或光环常驻）就不重复上
    const useful = list.filter(c => {
        if (c.heal > 0 && f.hp.max > 0 && f.hp.cur / f.hp.max >= 0.92) return false;
        const dup = (c.lex || []).some(x => x.entry && (f.status || []).some(s =>
            s.lexId === x.entry.id && (s.aura || num(s.turns) > 1)));
        return !dup;
    });
    // 一张值得出的都没有：放弃动作槽，不硬出（否则满血单位会白丢一个动作）
    if (!useful.length) return null;
    const pool = useful;
    const hurt = f.hp.max > 0 && f.hp.cur / f.hp.max < 0.5;
    if (hurt) {
        const heal = pool.find(c => c.heal > 0 || (c.lex || []).some(x => x.entry && x.entry.hook === 'heal'));
        if (heal) return heal;
    }
    const buff = pool.find(c => (c.lex || []).some(x => x.entry
        && ['shield', 'fortify', 'block', 'deflect', 'cover'].includes(x.entry.hook)));
    if (buff) return buff;
    // 剩下的随机，避免每回合都出同一张
    const r = rngFor(st, 'ai:' + f.id + ':' + st.round + ':' + slot).next();
    return pool[Math.floor(r * pool.length)] || pool[0] || null;
}

/**
 * 敌方意图：确定的攻击牌预告，玩家据此决策。每回合开始重算。
 * 攻击槽的 AI 严格按预告出牌，所以预告是可信的（见 aiPick）。
 */
export function refreshIntents(st) {
    if (!st) return;
    sideOf(st, 'enemy', true).forEach(f => {
        const c = aiPick(st, f, 'attack');
        f.intent = c ? c.name : '待机';
        f.intentKind = c ? 'atk' : 'idle';
        f.intentCard = c ? c.name : '';
    });
}
/**
 * AI 选目标：只在可达窗口（前 3 名存活）里选，否则箭头会指向没渲染的头像。
 * 我方优先级：队友指定支援目标 > 玩家集火 > 战术（spread 随机 / guard 血量比例最低 / focus 绝对血量最低）。
 * 敌方默认打血量比例最低的我方。
 */
function aiTargetIds(st, f, card) {
    if (!card || card.targetMode === 'self' || card.targetMode === 'environment') return [];
    if (card.targetMode === 'allEnemies' || card.targetMode === 'allAllies') return [];
    if (card.targetMode === 'twoEnemies' || card.targetMode === 'threeEnemies') return [];
    const legal = legalTargets(st, f, card);
    if (!legal.length) return [];
    const ratio = u => (u.hp.max > 0 ? u.hp.cur / u.hp.max : 1);
    if (card.targetMode === 'ally') {
        // 友方指向（治疗/增益）：给血量比例最低的
        const t = legal.slice().sort((a, b) => ratio(a) - ratio(b))[0];
        return t ? [t.id] : [];
    }
    if (f.side === 'ally') {
        const support = (st.support || {})[f.id];
        if (support) {
            const s = legal.find(x => x.id === support);
            if (s) return [s.id];
        }
        if (st.focusFire) {
            const focused = legal.find(x => x.id === st.focusFire);
            if (focused) return [focused.id];
        }
    }
    const tactic = st.tactic || 'focus';
    if (tactic === 'spread' && f.side === 'ally') {
        const r = rngFor(st, 'aitgt:' + f.id + ':' + st.round + ':' + st.beat).next();
        const pick = legal[Math.floor(r * legal.length)];
        return pick ? [pick.id] : [];
    }
    if (tactic === 'guard' || f.side !== 'ally') {
        const t = legal.slice().sort((a, b) => ratio(a) - ratio(b))[0];
        return t ? [t.id] : [];
    }
    const t = legal.slice().sort((a, b) => a.hp.cur - b.hp.cur)[0];
    return t ? [t.id] : [];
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
    /*
     * 注入排版（沿用用户 2026-12-11 定稿的行式；v2.1 清空后由 v7 独家承担）：
     *   战斗结果:
     *   胜 . 敌方全灭 · 用时 9 击 · 友方存活 4 / 4
     *   友方剩余状态
     *   林言HP 1026/1560MP 610/700SP 390/500
     *   敌方存活: 霜狼
     *
     * 行内**不加空格**（纯文本注入，空格会把一段拆成多句），
     * 只有检定式内部保留空格，因为那是给人读的算式。
     *
     * 「友方剩余状态」不能省：插件收战只把主角一个人的 HP/MP/SP 写回 MVU，
     * 队友与临时友方的终值必须由正文 AI 按这几行去更新变量。
     */
    const allies = (st.allies || []).filter(Boolean);
    const alive = allies.filter(f => f.alive).length;
    const total = allies.length || 1;
    const verdict = /撤离|脱离/.test(st.outcome) ? '逃' : (/我方全灭/.test(st.outcome) ? '败' : '胜');
    pushLine(st, '战斗结果:');
    pushLine(st, verdict + ' . ' + st.outcome + ' · 用时 ' + num(st.beat) + ' 击 · 友方存活 ' + alive + ' / ' + total);
    pushLine(st, '友方剩余状态');
    allies.forEach(f => {
        const hp = f.hp || {}, mp = f.mp || {}, sp = f.sp || {};
        let line = f.name + 'HP ' + num(hp.cur) + '/' + num(hp.max);
        if (num(mp.max) > 0) line += 'MP ' + num(mp.cur) + '/' + num(mp.max);
        if (num(sp.max) > 0) line += 'SP ' + num(sp.cur) + '/' + num(sp.max);
        if (!f.alive) line += '（倒）';
        pushLine(st, line);
    });
    const foes = (st.enemies || []).filter(f => f && f.alive).map(f => f.name);
    if (foes.length) pushLine(st, '敌方存活: ' + foes.join('、'));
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
    V7_VERSION, GRADES, FRONT_LIMIT, DEF_K, DOMAIN_LV, EQUIP_AURA_LV,
    createFighter, createBattle, allFighters, sideOf, findFighter, currentFighter,
    beginRound, endTurn, skipTurn, currentOrderInfo, cardsOf, playCard,
    autoAct, runAuto, finish, checkEnd, report, refreshIntents,
    lexRefs, attrBonus, statMods,
    applyAura, removeAura, checkAuras,
};
