/**
 * src/lexicon_engine.js — 61 条词条的结算内核（纯函数）
 * ============================================================================
 * 唯一数据源：`lexicon_data.js`（v1.10 · 61 条）。旧 EFFECT_IDS / MOD_KEYS 是废案，
 * 这里一个都没沿用。
 *
 * 设计：所有词条收敛成 **29 个结算点（hook）**。每个 hook 只做一件事，返回一份
 * 「结算补丁」，由 combat-keeper 在对应阶段取用：
 *
 *   出手前   interrupt_action · disrupt_attack · suppress_both（对抗打断）
 *            guard_shield · guard_heal（被打时挡下并自保）
 *   命中时   flat_dmg · true_dmg · armor_pen · ignore_shield（伤害侧）
 *            block · deflect（受击侧减伤）
 *   命中后   dot_pct · thorns · counter · assist（持续与触发）
 *   加值     check_up / check_down / hit_up / hit_down / eva_up / eva_down
 *            init_up / resist_up / resist_down / fortify（常驻或限时）
 *   状态     heal · shield · cover · sure_hit
 *
 * 纯函数、无宿主、无 AI、无随机源（rng 注入）。任何一条词条都必须能在
 * `applyEntry()` 里走通，否则视为未落地。
 */

import { LEXICON_BY_ID, valueAt, usableAt } from './lexicon_data.js';

/* ---------------- 单位换算 ---------------- */

function hpOf(u) {
    if (!u) return 1;
    const v = u.maxHp ?? u.mhp ?? u.hpMax ?? (u.hp && u.hp.max);
    return Math.max(1, Number(v) || 1);
}

/** 把词条值换算成实际数值。 */
function amountOf(entry, level, self, foe) {
    const v = valueAt(entry, level);
    if (v === null) return 0;
    switch (entry.unit) {
        case 'pct_hp': return Math.round(hpOf(self) * v / 100);
        case 'pct': return v;          // 百分比，调用方决定作用面
        case 'dmg': return v;          // 点数伤害
        case 'pt': return v;           // 检定加值
        case 'flag': return 1;
        default: return v;
    }
}

/* ---------------- 各 hook 的补丁 ---------------- */

/** 伤害侧：额外固定伤害 / 真实伤害 / 破甲 / 忽盾。 */
function patchDamage(entry, level) {
    const v = amountOf(entry, level, entry._self, entry._foe);
    switch (entry.hook) {
        case 'flat_dmg': return { flat: v };
        case 'true_dmg': return { trueDmg: v };
        case 'armor_pen': return { armorPenPct: v };
        case 'ignore_shield': return { ignoreShieldPct: v };
        default: return {};
    }
}

/** 检定侧：命中 / 闪避 / 先攻 / 抵抗 / 五维检定。 */
function patchCheck(entry, level) {
    const v = amountOf(entry, level);
    const neg = entry.sign === 'neg' ? -1 : 1;
    switch (entry.hook) {
        case 'check_up': return { attr: { [entry.attr]: v } };
        case 'check_down': return { attr: { [entry.attr]: -v } };
        case 'hit_up': return { hit: v };
        case 'hit_down': return { hit: -v };
        case 'eva_up': return { eva: v };
        case 'eva_down': return { eva: -v };
        case 'init_up': return { init: v };
        case 'resist_up': return { resist: v };
        case 'resist_down': return { resist: -v };
        default: return {};
    }
}

/** 减伤侧：坚固（恒定减伤）/ 格挡 / 偏斜（按次）。 */
function patchMitigate(entry, level) {
    const v = amountOf(entry, level);
    switch (entry.hook) {
        case 'fortify': return { reducePct: v };
        case 'block': return { blockPct: v, perHit: true };
        case 'deflect': return { deflectPct: v, perHit: true };
        case 'thorns': return { thornsPct: v };
        case 'cover': return { coverPct: v };
        default: return {};
    }
}

/** 状态侧：回复 / 护盾 / 持续伤害 / 必中。 */
function patchStatus(entry, level, self, foe) {
    const v = amountOf(entry, level, self, foe);
    switch (entry.hook) {
        case 'heal': return { heal: v };
        case 'shield': return { shield: v };
        case 'dot_pct': return { dotPct: valueAt(entry, level), dotTurns: (entry.turns || {})[level] || 1 };
        case 'sure_hit': return { sureHit: true };
        default: return {};
    }
}

/* ---------------- 对抗类（出手前 / 被打时） ---------------- */

/** 掷一颗 d20。兼容两种随机源：函数（返回 0–1）或引擎的 {d20()}。 */
function d20Of(rng) {
    if (typeof rng === 'function') return 1 + Math.floor(rng() * 20);
    if (rng && typeof rng.d20 === 'function') return rng.d20();
    return 1 + Math.floor(Math.random() * 20);
}

/**
 * 对抗检定：施法者用自身属性 vs 对面属性，双方各 d20。
 * 断江/乱星/镇天是「敌动我断」，拒潮/汲川是「敌打我挡」。
 * @returns {{pass:boolean, mine:number, theirs:number, dc:number}}
 */
function contest(entry, level, self, foe, rng) {
    const extra = level >= 6 ? 5 : 0;              // 六级额外：对抗检定 +5
    const a = (self.attrs || {})[entry.vs] || 0;
    const b = (foe.attrs || {})[entry.vs] || 0;
    const mine = d20Of(rng) + a + extra;
    const theirs = d20Of(rng) + b;
    return { pass: mine >= theirs, mine, theirs, dc: theirs, extra };
}

/**
 * 被打时触发（拒潮 / 汲川）。
 * 返回 { blocked, shield, heal, buff, reason }
 */
export function onGuard(entry, level, self, foe, rng, state) {
    if (!entry) return { blocked: false };
    const used = (state && state.used) || 0;
    if (entry.maxTrigger && used >= entry.maxTrigger) return { blocked: false, reason: 'trigger-limit' };
    const c = contest(entry, level, self, foe, rng);
    if (!c.pass) return { blocked: false, roll: c };
    const v = valueAt(entry, level) || 0;
    const base = Math.round(hpOf(self) * v / 100);
    return {
        blocked: true,
        roll: c,
        shield: entry.hook === 'guard_shield' ? base : 0,
        heal: entry.hook === 'guard_heal' ? base : 0,
        buff: entry.onGuardBuff || null,
        buffTurns: entry.buffTurns || 2,
    };
}

/**
 * 打断（断江 / 乱星 / 镇天）。不是「打完罚」而是「打得成打不成」。
 * @returns {{stop:boolean, miss:boolean, dmg:number, roll:object}}
 */
export function onInterrupt(entry, level, self, foe, rng) {
    if (!entry) return { stop: false, dmg: 0 };
    const c = contest(entry, level, self, foe, rng);
    if (!c.pass) return { stop: false, dmg: 0, roll: c };
    const dmg = valueAt(entry, level) || 0;
    const miss = entry.hook === 'disrupt_attack' ? true
        : entry.hook === 'suppress_both' ? true
        : false;
    return { stop: true, miss: !!(miss && entry.missRate !== undefined), dmg, roll: c };
}

/* ---------------- 统一入口 ---------------- */

/**
 * 对任意一条词条做一次结算，产出补丁。
 *
 * @param {object} p
 * @param {string|object} p.entry   词条 id 或对象
 * @param {number} p.level          词条等级 1–6
 * @param {object} p.self           施法者/持有者
 * @param {object} [p.foe]          目标
 * @param {function} [p.rng]        随机源（0–1），测试可注入
 * @param {string} [p.phase]        pre | hit | post | tick
 * @returns {{ok:boolean, hook:string, patch:object, log:string, value:number|null}}
 */
export function applyEntry(p) {
    const entry = typeof p.entry === 'string' ? LEXICON_BY_ID.get(p.entry) : p.entry;
    if (!entry) return { ok: false, hook: '', patch: {}, log: '未知词条', value: null };
    const level = Math.min(6, Math.max(1, Number(p.level) || 1));
    if (!usableAt(entry, level)) {
        return { ok: false, hook: entry.hook, patch: {}, log: entry.name + ' 在 ' + level + ' 级不可用', value: null };
    }

    const self = p.self || {};
    const foe = p.foe || null;
    const v = valueAt(entry, level);
    let patch = {};
    let log = '';

    switch (entry.hook) {
        /* 对抗（pre） */
        case 'interrupt_action':
        case 'disrupt_attack':
        case 'suppress_both': {
            const r = onInterrupt(entry, level, self, foe, p.rng);
            patch = { stop: r.stop, miss: r.miss, punish: r.dmg, contest: r.roll };
            log = entry.name + ' → 对抗 ' + (r.roll ? r.roll.mine + ':' + r.roll.theirs : '—')
                + (r.stop ? ' 打断' + (r.dmg ? '，罚伤 ' + r.dmg : '') : ' 未生效');
            break;
        }
        case 'guard_shield':
        case 'guard_heal': {
            const r = onGuard(entry, level, self, foe, p.rng, p.state);
            patch = { blocked: r.blocked, shield: r.shield, heal: r.heal, buff: r.buff, buffTurns: r.buffTurns };
            log = entry.name + ' → ' + (r.blocked ? ('挡下' + (r.shield ? '，护盾 ' + r.shield : '') + (r.heal ? '，回复 ' + r.heal : '')) : '未挡下');
            break;
        }
        case 'dot_pct': {
            patch = patchStatus(entry, level, self, foe);
            log = entry.name + ' → 每回合 ' + patch.dotPct + '% 最大生命，持续 ' + patch.dotTurns + ' 回合';
            break;
        }
        case 'heal':
        case 'shield':
        case 'sure_hit': {
            patch = patchStatus(entry, level, self, foe);
            log = entry.name + ' → ' + (patch.heal ? '回复 ' + patch.heal : patch.shield ? '护盾 ' + patch.shield : '必中');
            break;
        }
        case 'counter':
        case 'assist': {
            patch = { proc: v, kind: entry.hook };
            log = entry.name + ' → 触发时 ' + v + ' 点';
            break;
        }
        default: {
            const d = patchDamage(entry, level);
            const c = patchCheck(entry, level);
            const m = patchMitigate(entry, level);
            patch = { ...d, ...c, ...m };
            log = entry.name + ' → ' + JSON.stringify(patch);
        }
    }

    return { ok: true, hook: entry.hook, patch, log, value: v };
}

/**
 * 同一件物品/技能内不允许同名词条（跨行也不行）；镇天不与断江/乱星并存。
 * @returns {string[]} 违规说明
 */
export function checkCombination(entries) {
    const errs = [];
    const seen = new Set();
    const groups = new Set();
    for (const it of entries || []) {
        const e = typeof it === 'string' ? LEXICON_BY_ID.get(it.id || it) : it.entry;
        if (!e) continue;
        if (seen.has(e.name)) errs.push('同名词条重复：' + e.name);
        seen.add(e.name);
        groups.add(e.group);
    }
    if (groups.has('zhentian') && (groups.has('duanjiang') || groups.has('luanxing'))) {
        errs.push('镇天不能与断江 / 乱星并存');
    }
    if (groups.has('juchao') && groups.has('jichuan')) {
        errs.push('拒潮与汲川只能选一条');
    }
    return errs;
}

export default { applyEntry, onGuard, onInterrupt, checkCombination };
