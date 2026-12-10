/**
 * core/combat_link.js — 战斗内核与插件的接线层
 * ============================================================================
 * 职责边界：
 *   战斗数值     Combat（src/combat-keeper.js）本地算，不问 AI
 *   战斗状态     插件 storage 按 chatScope 存，不写进 state / stat_data
 *   生命与资源   战斗结束时一次性写回 stat_data（卡自带状态栏跟着刷新）
 *   战报         走 core/injector.js 的 battle 组，玩家发送后贴在消息尾部
 *
 * 为什么战斗状态不写 stat_data：写到一半的回合、临时 CD、本次遭遇的敌人表，
 * 都不该出现在玩家变量里。写进去卡脚本会尝试解析，出一次错就整楼红。
 */

import Combat from '../src/combat-keeper.js';
import { queueSection } from './injector.js';
import { BANDS, getPendingEncounter, clearPendingEncounter, setPendingEncounter, parseBattleSignal } from './battle_signal.js';

let battle = null;         // 当前遭遇（Combat.buildEncounter 的产物）
let persist = null;        // (v) => void
let snapFn = null;         // () => snapshot（item_link.getSnapshot）
let commitFn = null;       // (allies) => void  写回 HP/MP/SP
let packRef = null;        // () => 世界规则包（评级表 / 层级系数 / 减伤分母从这来）
let installed = false;
let lastError = '';

/**
 * 把世界规则包压成战斗内核认的「刻度」。
 * 只取四个数：评级表、层级系数、减伤分母、属性乘数 —— 其余的包内容（品质、槽位）
 * 战斗用不到，塞进战斗存档只是浪费。
 */
function scaleOf() {
    let p = null;
    try { p = typeof packRef === 'function' ? packRef() : null; } catch (_) { p = null; }
    if (!p) return null;
    const dm = p.damageModel || {};
    return {
        rating: Array.isArray(dm.rating) ? dm.rating : [],
        tierCoef: Array.isArray(p.tierCoef) ? p.tierCoef : [],
        defenseK: dm.defenseK,
        attrMultiplier: dm.attrMultiplier,
    };
}

/** @param {object} deps { load(), save(v), snapshot(), commit(allies), getPack() } */
export function installCombatLink(deps = {}) {
    if (installed) {
        // 允许热更新依赖：玩家重新解析世界规则后，刻度要立刻生效，
        // 但战斗状态不能被重置（重装一次就丢了打到一半的局）。
        if (typeof deps.getPack === 'function') packRef = deps.getPack;
        if (typeof deps.snapshot === 'function') snapFn = deps.snapshot;
        if (typeof deps.commit === 'function') commitFn = deps.commit;
        if (typeof deps.save === 'function') persist = deps.save;
        return { ok: true, already: true };
    }
    persist = typeof deps.save === 'function' ? deps.save : null;
    snapFn = typeof deps.snapshot === 'function' ? deps.snapshot : null;
    commitFn = typeof deps.commit === 'function' ? deps.commit : null;
    packRef = typeof deps.getPack === 'function' ? deps.getPack : null;
    try { battle = normalizeBattle(typeof deps.load === 'function' ? deps.load() : null); } catch (e) { battle = null; }
    installed = true;
    return { ok: true };
}

/**
 * 旧存档归一化：v2.0 存下来的战斗对象没有 plan/beat 字段，
 * 直接读会拿到 undefined 并在第一步就崩。这里补齐默认值。
 */
export function normalizeBattle(b) {
    if (!b || typeof b !== 'object') return null;
    if (!Array.isArray(b.allies)) b.allies = [];
    if (!Array.isArray(b.enemies)) b.enemies = [];
    if (!Array.isArray(b.lines)) b.lines = [];
    if (!Array.isArray(b.log)) b.log = [];
    if (!b.beat) b.beat = Number(b.round) || 0;
    if (b.beatInRound == null) b.beatInRound = 0;
    if (!b.beatsPerRound) b.beatsPerRound = Combat.BEATS_PER_ROUND;
    if (!b.plans || typeof b.plans !== 'object') b.plans = {};
    b.allies.concat(b.enemies).forEach(f => {
        if (!f) return;
        if (!f.cd) f.cd = {};
        if (!f.uses) f.uses = {};
        if (f.guardBeat == null) f.guardBeat = -1;
        f._cards = null;          // 解析缓存不跨档，读档后重算
    });
    return b;
}

function save() {
    try { if (persist) persist(battle); } catch (e) { /* noop */ }
}

/* ---------------------------------------------------------------- 信号 */

/** 正文 AI 给的待战遭遇（P1-4 暂存，P1-5 的对战按钮读它）。 */
export function pendingEncounter() {
    return getPendingEncounter();
}

/**
 * 手动喂一段正文给信号解析器（诊断 / 实机自验用）。
 * 与运行时走同一条路：解析 → 夹紧 → 暂存。唯一的差别是没经过 MESSAGE_RECEIVED。
 */
export function feedSignal(text) {
    const r = parseBattleSignal(text, (function () {
        try { return typeof packRef === 'function' ? packRef() : null; } catch (_) { return null; }
    })());
    if (r.ok) setPendingEncounter(r, text);
    return r;
}

export function dropPendingEncounter() {
    return clearPendingEncounter();
}

/**
 * 用待战信号直接开战（对战按钮点下去就是这一步）。
 * 开成功后清掉信号，避免同一场被点两次。
 */
export function startPendingBattle(opts = {}) {
    // 已经有一场打到一半：不许被新信号顶掉，否则玩家的局凭空消失
    if (battle && !battle.over) return { ok: false, reason: 'in-battle' };
    const p = getPendingEncounter();
    if (!p || !Array.isArray(p.enemies) || !p.enemies.length) {
        return { ok: false, reason: 'no-signal' };
    }
    const r = startBattle({ ...opts, enemies: p.enemies, name: opts.name || '遭遇战' });
    if (r.ok) clearPendingEncounter();
    return r;
}

/* ---------------------------------------------------------------- 建档 */

/** 从角色快照造我方战斗者。没有可战之身（无 MVU 数据 / HP 上限为 0）时返回 null。 */
export function heroFighter() {
    const snap = snapFn ? snapFn() : null;
    if (!snap || !snap.hero) return null;
    const h = snap.hero;
    const p = snap.pools || {};
    // HP 上限为 0 = 没有真实角色数据。开这种战斗毫无意义（第一击就死），
    // 而且会让人误以为「已经读到角色了」。直接当没有。
    if (!p.hp || !(Number(p.hp.max) > 0)) return null;
    return {
        id: 'hero',
        name: (snap.hero.name) || '你',
        side: 'ally',
        level: h.level,
        tier: h.tier,
        // 属性优先用快照算好的语义槽（str/agi/con/int/spi）：
        // 卡里写「根骨/悟性/神识」时，normAttrs 只认中文五维，会全归零。
        attrs: (h.attrSlots && typeof h.attrSlots === 'object')
            ? Combat.normAttrs(h.attrSlots)
            : Combat.normAttrs(h.attrs),
        atk: h.equipAtk || 0,
        def: h.equipDef || 0,
        hit: h.equipCheck || 0,
        eva: h.equipEva || 0,
        hp: p.hp ? { cur: p.hp.cur, max: p.hp.max } : undefined,
        mp: p.mp ? { cur: p.mp.cur, max: p.mp.max } : undefined,
        sp: p.sp ? { cur: p.sp.cur, max: p.sp.max } : undefined,
        // 技能在快照的 snap.skills（技能桶视图）上，不在 hero 上。
        // v2.0 读的是 h.skills（永远是 undefined）→ 主角整场只有普攻，配牌也就无从谈起。
        skills: (snap.skills && snap.skills.length) ? snap.skills : (h.skills || []),
    };
}

/**
 * 没有详细属性时，按等级推一个合理的敌人（只用于建档，具体数值仍由 Combat 算）。
 * 依据《核心数值总表》的层级区间取中位。
 */
export function suggestEnemy(spec) {
    const s = spec || {};
    const level = Math.max(1, Number(s.level) || 1);
    const tier = Math.ceil(level / 4);                 // Lv1-4 → 一层
    // 层级系数跟着这张卡走（修仙卡与西幻的层级刻度不是一套）
    const sc = scaleOf();
    const tbl = (sc && sc.tierCoef && sc.tierCoef.length) ? sc.tierCoef : Combat.TIER_COEF;
    const coef = tbl[Math.min(tbl.length - 1, tier - 1)];
    const base = Math.round(8 + tier * 4);             // 三层 ≈ 20
    // 按《核心数值总表》的层级刻度取中位。血量走 HP 乘数（1/2/4/10/20/40/100），
    // 基准 350 —— 三层 ≈ 1400，与三层角色同量级，打起来才有来有回。
    // 这张基准表与 core/battle_signal.js 的 BANDS 是同一份（单源），
    // 敌人从信号来还是从等级推，都落在同一区间里。
    const b = BANDS;
    const i = Math.min(6, tier - 1);
    const hpBand = b.hp[i];
    const atkBand = b.atk[i];
    const defBand = b.def[i];
    return {
        id: s.id || s.name,
        name: s.name || '敌人',
        side: 'enemy',
        level,
        tier,
        attrs: {
            str: base, agi: base - 2, con: base - 1, int: Math.max(4, base - 6), spi: Math.max(4, base - 5),
        },
        atk: Number(s.atk) || atkBand,
        def: Number(s.def) || defBand,
        hit: Number(s.hit) || Math.round(tier * 3),
        eva: Number(s.eva) || Math.round(tier * 2),
        hp: { cur: Number(s.hp) || hpBand, max: Number(s.hp) || hpBand },
        skills: s.skills || [],
        _coef: coef,
    };
}

/**
 * 开一场战斗。
 * @param {object} opts { enemies:[{name,level,...}], name, seed, allies? }
 */
export function startBattle(opts = {}) {
    const hero = (opts.allies && opts.allies[0]) || heroFighter();
    if (!hero) { lastError = 'no-hero'; return { ok: false, reason: 'no-hero' }; }
    const enemies = (opts.enemies || []).map(e => (e.attrs ? e : suggestEnemy(e)));
    if (!enemies.length) { lastError = 'no-enemies'; return { ok: false, reason: 'no-enemies' }; }

    battle = Combat.buildEncounter({
        name: opts.name || '遭遇战',
        seed: opts.seed || (Date.now() + '#' + enemies.map(e => e.name).join(',')),
        allies: opts.allies || [hero],
        enemies,
        tactic: opts.tactic || 'focus',
        scale: scaleOf(),      // 这张卡的评级表 / 层级系数 / 减伤分母
    });
    save();
    lastError = '';
    return { ok: true, state: battle };
}

/** 打一个回合。orders 为空 = 双方全部普攻。 */
export function act(orders = []) {
    if (!battle) return { ok: false, reason: 'no-battle' };
    if (battle.over) return { ok: false, reason: 'already-over' };
    Combat.round(battle, orders);
    save();
    return { ok: true, state: battle, over: battle.over, outcome: battle.outcome };
}

/**
 * 收战：战报入队 + 生命写回。
 * @returns {object} { ok, report, queued }
 */
export function finishBattle(opts = {}) {
    if (!battle) return { ok: false, reason: 'no-battle' };
    if (!battle.over) Combat.finish(battle, opts.outcome || '停战');

    const text = Combat.report(battle);
    let queued = false;
    if (text && opts.silent !== true) {
        try { queued = queueSection('battle', [text]); } catch (e) { lastError = String(e && e.message || e); }
    }
    try { if (commitFn) commitFn(battle.allies); } catch (e) { lastError = String(e && e.message || e); }

    const done = { report: text, state: battle, queued };
    battle = null;
    save();
    return { ok: true, ...done };
}

export function abortBattle() {
    battle = null;
    save();
    return { ok: true };
}

export function getBattleState() { return battle; }

/* ---------------------------------------------------------------- 配牌（v2.1） */

/** 主角可用的卡（卡池用）。没开战也能取，准备屏要它。 */
export function heroCards() {
    const me = battle && battle.allies && battle.allies[0];
    const f = me || heroFighter();
    return f ? Combat.cardsOf(f).map(c => Object.assign({}, c)) : [];
}

/** 某个单位当前可用的卡（队友/敌人自动配牌展示用）。 */
export function cardsOfUnit(id) {
    const f = battle ? Combat.findFighter(battle, id) : null;
    return f ? Combat.cardsOf(f).map(c => Object.assign({}, c)) : [];
}

/** 预检：只算，不改状态。UI 拿它灰化槽位。 */
export function previewDeck(deck) {
    if (!battle) return { ok: false, reason: 'no-battle', slots: [] };
    return Combat.validateDeck(battle, deck, battle.allies[0]);
}

/** 写入本轮配牌（主角）。 */
export function planBattle(deck) {
    if (!battle) return { ok: false, reason: 'no-battle' };
    if (battle.over) return { ok: false, reason: 'already-over' };
    const r = Combat.plan(battle, deck);
    save();
    return r;
}

/** 战斗策略：集火 focus / 分散 spread / 护佑 guard。影响我方挑目标。 */
export function setTactic(t) {
    if (!battle) return { ok: false, reason: 'no-battle' };
    battle.tactic = (t === 'spread' || t === 'guard') ? t : 'focus';
    save();
    return { ok: true, tactic: battle.tactic };
}

/**
 * 引擎侧自动配牌（UI「自动配牌」按钮用）。
 * 与队友/敌人开局自动配牌走同一套规则，所以玩家按出来的牌和自己不看时的
 * 队友排法是一致的，不会出现「手动自动两套强度」。
 * @returns {Array<{attack:object|null, action:object|null}>}
 */
export function autoDeck(id) {
    if (!battle) return [];
    const f = id ? Combat.findFighter(battle, id) : (battle.allies || [])[0];
    if (!f) return [];
    return Combat.autoDeal(battle, f).map(b => ({
        attack: b.attack ? Combat.asCard(f, b.attack) : null,
        action: b.action ? Combat.asCard(f, b.action) : null,
    }));
}

/** 推一击。返回本击新增的战报行，供 UI 逐条演出。 */
export function stepBattle() {
    if (!battle) return { ok: false, reason: 'no-battle' };
    if (battle.over) return { ok: false, reason: 'already-over' };
    const beforeLine = battle.lines.length;
    const beforeEv = (battle.events || []).length;
    Combat.step(battle);
    save();
    return {
        ok: true, state: battle, over: battle.over, outcome: battle.outcome,
        lines: battle.lines.slice(beforeLine),
        events: (battle.events || []).slice(beforeEv),
    };
}

/** 推完本轮（3 击）。 */
export function runRoundBattle() {
    if (!battle) return { ok: false, reason: 'no-battle' };
    if (battle.over) return { ok: false, reason: 'already-over' };
    const beforeLine = battle.lines.length;
    const beforeEv = (battle.events || []).length;
    Combat.runRound(battle);
    save();
    return {
        ok: true, state: battle, over: battle.over, outcome: battle.outcome,
        lines: battle.lines.slice(beforeLine),
        events: (battle.events || []).slice(beforeEv),
    };
}

/** 当前战斗的战报（UI 预览用，不消费状态）。 */
export function battleReport() {
    return battle ? Combat.report(battle) : '';
}
export function isBattling() { return !!battle && !battle.over; }
export function getCombatDiag() { return { installed, active: !!battle, round: battle ? battle.round : 0, lastError }; }

export default {
    installCombatLink, heroFighter, suggestEnemy, startBattle, act, finishBattle,
    abortBattle, getBattleState, isBattling, getCombatDiag, battleReport,
    // v2.1 配牌
    normalizeBattle, heroCards, cardsOfUnit, previewDeck, planBattle, setTactic, autoDeck,
    stepBattle, runRoundBattle,
};
