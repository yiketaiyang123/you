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

let battle = null;         // 当前遭遇（Combat.buildEncounter 的产物）
let persist = null;        // (v) => void
let snapFn = null;         // () => snapshot（item_link.getSnapshot）
let commitFn = null;       // (allies) => void  写回 HP/MP/SP
let installed = false;
let lastError = '';

/** @param {object} deps { load(), save(v), snapshot(), commit(allies) } */
export function installCombatLink(deps = {}) {
    if (installed) return { ok: true, already: true };
    persist = typeof deps.save === 'function' ? deps.save : null;
    snapFn = typeof deps.snapshot === 'function' ? deps.snapshot : null;
    commitFn = typeof deps.commit === 'function' ? deps.commit : null;
    try { battle = (typeof deps.load === 'function' ? deps.load() : null) || null; } catch (e) { battle = null; }
    installed = true;
    return { ok: true };
}

function save() {
    try { if (persist) persist(battle); } catch (e) { /* noop */ }
}

/* ---------------------------------------------------------------- 建档 */

/** 从角色快照造我方战斗者。 */
export function heroFighter() {
    const snap = snapFn ? snapFn() : null;
    if (!snap || !snap.hero) return null;
    const h = snap.hero;
    const p = snap.pools || {};
    return {
        id: 'hero',
        name: (snap.hero.name) || '你',
        side: 'ally',
        level: h.level,
        tier: h.tier,
        attrs: Combat.normAttrs(h.attrs),   // 中文键（力量/敏捷…）在这里统一成 str/agi…
        atk: h.equipAtk || 0,
        def: h.equipDef || 0,
        hit: h.equipCheck || 0,
        eva: h.equipEva || 0,
        hp: p.hp ? { cur: p.hp.cur, max: p.hp.max } : undefined,
        mp: p.mp ? { cur: p.mp.cur, max: p.mp.max } : undefined,
        sp: p.sp ? { cur: p.sp.cur, max: p.sp.max } : undefined,
        skills: h.skills || [],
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
    const coef = Combat.TIER_COEF[Math.min(6, tier - 1)];
    const base = Math.round(8 + tier * 4);             // 三层 ≈ 20
    // 按《核心数值总表》的层级刻度取中位。血量走 HP 乘数（1/2/4/10/20/40/100），
    // 基准 350 —— 三层 ≈ 1400，与三层角色同量级，打起来才有来有回。
    const i = Math.min(6, tier - 1);
    const hpBand = [350, 700, 1400, 3500, 7000, 14000, 35000][i];
    const atkBand = [15, 65, 150, 330, 850, 1900, 4500][i];
    const defBand = [100, 200, 300, 600, 1200, 2400, 4000][i];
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

/** 当前战斗的战报（UI 预览用，不消费状态）。 */
export function battleReport() {
    return battle ? Combat.report(battle) : '';
}
export function isBattling() { return !!battle && !battle.over; }
export function getCombatDiag() { return { installed, active: !!battle, round: battle ? battle.round : 0, lastError }; }

export default {
    installCombatLink, heroFighter, suggestEnemy, startBattle, act, finishBattle,
    abortBattle, getBattleState, isBattling, getCombatDiag, battleReport,
};
