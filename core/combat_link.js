import {appearanceOf} from '../src/appearance.js';
/**
 * core/combat_link.js — 战斗内核与插件的接线层
 * ============================================================================
 * 职责边界：
 *   战斗数值     CombatV7（src/combat-v7.js）本地算，不问 AI
 *   战斗状态     插件 storage 按 chatScope 存，不写进 state / stat_data
 *   生命与资源   战斗结束时一次性写回 stat_data（卡自带状态栏跟着刷新）
 *   战报         走 core/injector.js 的 battle 组，玩家发送后贴在消息尾部
 *
 * 为什么战斗状态不写 stat_data：写到一半的回合、临时 CD、本次遭遇的敌人表，
 * 都不该出现在玩家变量里。写进去卡脚本会尝试解析，出一次错就整楼红。
 *
 * v2.1（配牌三击一轮）已彻底清空：这里只剩 v7 一条通道。
 * src/combat-keeper.js 只保留 normAttrs / TIER_COEF 两个工具函数。
 */

import Combat from '../src/combat-keeper.js';
import CombatV7 from '../src/combat-v7.js';
import { recordOf, pushBattleRecord } from './battle_log.js';
import { queueSection } from './injector.js';
import { MAX_UNITS, MAX_FRIENDS, BANDS, bandOf, getPendingEncounter, clearPendingEncounter, setPendingEncounter, parseBattleSignal } from './battle_signal.js';
import { getLastCharacterMessage } from './st_adapter.js';

let battleV7 = null;       // v7 真实战斗页状态
let persistV7 = null;      // (v) => void
let snapFn = null;         // () => snapshot（item_link.getSnapshot）
let commitFn = null;       // (allies) => void  写回 HP/MP/SP
let consumeFn = null;      // (names[]) => void 收战时扣掉用掉的消耗品
let packRef = null;        // () => 世界规则包（评级表 / 层级系数 / 减伤分母从这来）
let installed = false;
let lastError = '';

/**
 * 战牌面板（持久化，刷新后要能恢复）：
 *   { kind:'pending', at, enemies:[{name,level}] }   待战 —— 按钮一直挂着
 *   { kind:'fighting', at, name }                    战斗中
 *   { kind:'result', at, outcome, win, report }      已结束 —— 牌子改成结果
 * 为什么单独存：待战遭遇原先只在内存里，刷新页面就没了，玩家得重新等 AI 发信号。
 */
let board = null;
let boardSave = null;      // (board|null) => void
let pendingSave = null;    // (encounter|null) => void

export function getBoard() { return board; }

/** 从存储读回（不触发回写，避免读一次就写一次）。 */
export function hydrateBoard(rec) { board = rec || null; return board; }

export function setBoard(rec) {
    board = rec || null;
    try { if (boardSave) boardSave(board); } catch (_) { /* noop */ }
    return board;
}

/** 待战遭遇也落盘：刷新后交战牌要能自己回来。 */
export function persistPending(enc) {
    try { if (pendingSave) pendingSave(enc || null); } catch (_) { /* noop */ }
}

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

/** @param {object} deps { loadV7(), saveV7(v), snapshot(), commit(allies), getPack() } */
export function installCombatLink(deps = {}) {
    if (installed) {
        // 允许热更新依赖：玩家重新解析世界规则后，刻度要立刻生效，
        // 但战斗状态不能被重置（重装一次就丢了打到一半的局）。
        if (typeof deps.getPack === 'function') packRef = deps.getPack;
        if (typeof deps.snapshot === 'function') snapFn = deps.snapshot;
        if (typeof deps.commit === 'function') commitFn = deps.commit;
        if (typeof deps.consume === 'function') consumeFn = deps.consume;
        if (typeof deps.saveV7 === 'function') persistV7 = deps.saveV7;
        if (typeof deps.boardSave === 'function') boardSave = deps.boardSave;
        if (typeof deps.pendingSave === 'function') pendingSave = deps.pendingSave;
        return { ok: true, already: true };
    }
    persistV7 = typeof deps.saveV7 === 'function' ? deps.saveV7 : null;
    snapFn = typeof deps.snapshot === 'function' ? deps.snapshot : null;
    commitFn = typeof deps.commit === 'function' ? deps.commit : null;
    consumeFn = typeof deps.consume === 'function' ? deps.consume : null;
    packRef = typeof deps.getPack === 'function' ? deps.getPack : null;
    boardSave = typeof deps.boardSave === 'function' ? deps.boardSave : null;
    pendingSave = typeof deps.pendingSave === 'function' ? deps.pendingSave : null;
    try { board = typeof deps.boardLoad === 'function' ? (deps.boardLoad() || null) : null; } catch (_) { board = null; }
    try { battleV7 = typeof deps.loadV7 === 'function' ? (deps.loadV7() || null) : null; } catch (e) { battleV7 = null; }
    if(battleV7)CombatV7.refreshBattleElements(battleV7);
    // JSON storage breaks shared fighter references. Preserve turn order and cursor.
    if (Array.isArray(battleV7?.order)) {
        const units = new Map([...(battleV7.allies || []), ...(battleV7.enemies || [])].map(f => [f.id, f]));
        battleV7.order = battleV7.order.map(f => units.get(f?.id ?? f) || { alive: false });
    }
    installed = true;
    return { ok: true };
}

/** 切聊天时复位战斗接线：进行中的战斗、战牌与待战都不能跨聊天。 */
export function resetCombatLink() {
    battleV7 = null;
    persistV7 = null;
    snapFn = null;
    commitFn = null;
    consumeFn = null;
    packRef = null;
    installed = false;
    lastError = '';
    board = null;
    boardSave = null;
    pendingSave = null;
    // 待战遭遇是模块级内存：换聊天不主动清，旧聊天的「进入对战」会一直挂在新聊天上。
    clearPendingEncounter();
    return { ok: true };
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
export function feedSignal(text, meta = {}) {
    const r = parseBattleSignal(text, (function () {
        try { return typeof packRef === 'function' ? packRef() : null; } catch (_) { return null; }
    })());
    if (r.ok) {
        let anchor = meta || {};
        if (!Number.isInteger(anchor.floor)) {
            try {
                const last = getLastCharacterMessage();
                if (last) anchor = { ...anchor, floor: last.id, sendDate: last.sendDate ?? null };
            } catch (_) { /* noop */ }
        }
        const enc = setPendingEncounter(r, text, anchor);
        persistPending(enc);
    }
    return r;
}

/** 刷新/换聊天后把落盘的待战恢复回内存（战牌要能自己回来）。 */
export function restorePending(enc) {
    if (!enc || !Array.isArray(enc.enemies) || !enc.enemies.length) {
        clearPendingEncounter();
        return false;
    }
    setPendingEncounter(enc, enc.raw || '');
    return true;
}

export function dropPendingEncounter() {
    const r = clearPendingEncounter();
    persistPending(null);
    return r;
}

/**
 * 旧版「没点交战牌直接回复 → 逃跑成功」留下的战果牌：
 * 只有一次逃跑检定，没有任何 v7 战斗数据，也不是真正的战报。
 */
export function isLegacyAutoFleeBoard(rec) {
    return !!(rec && rec.kind === 'result' && rec.escaped === true && rec.v7 !== true
        && !(Array.isArray(rec.enemies) && rec.enemies.length)
        && /^逃跑检定：/.test(String(rec.report || '')));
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
        appearance: appearanceOf(h),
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
        // 装备的战斗属性（check.* / flat.* / pct.*）：战斗里由 modsFor() 汇总生效。
        // 漏这一行的话，面板上写着「命中检定 +2」，掷骰时却不加。
        mods: Array.isArray(h.equipMods) ? h.equipMods : [],
        // 装备词条（v1.10 · 61 条）：引擎按 hook 结算，不再走上面那套旧 mods
        lex: Array.isArray(h.equipLex) ? h.equipLex : [],
        hp: p.hp ? { cur: p.hp.cur, max: p.hp.max } : undefined,
        mp: p.mp ? { cur: p.mp.cur, max: p.mp.max } : undefined,
        sp: p.sp ? { cur: p.sp.cur, max: p.sp.max } : undefined,
        // 技能在快照的 snap.skills（技能桶视图）上，不在 hero 上。
        // v2.0 读的是 h.skills（永远是 undefined）→ 主角整场只有普攻，配牌也就无从谈起。
        skills: (snap.skills && snap.skills.length) ? snap.skills : (h.skills || []),
        // 消耗品也进卡池（v2.7）：从背包里按可结算数值筛出来的
        items: Array.isArray(snap.items) ? snap.items : [],
        // 武器/防具/饰品的元素组合：由战斗引擎编译成持有者常驻效果（不占行动槽）
        equip: Array.isArray(snap.equip) ? snap.equip.slice() : [],
    };
}

/**
 * 卡内队友（角色卡队伍容器里的人）。
 * 数据来自 MVU，不来自 AI —— 玩家在状态栏里看到多少血，战斗里就该是多少血。
 */
export function partyFighters(heroName) {
    let snap = null;
    try { snap = snapFn ? snapFn() : null; } catch (_) { return []; }
    const list = (snap && Array.isArray(snap.party)) ? snap.party : [];
    const out = [];
    const seen = Object.create(null);
    if (heroName) seen[heroName] = 1;
    list.forEach(u => {
        if (!u || !u.name) return;
        if (seen[u.name]) return;          // 主角自己被塞进队伍列表时剔除
        seen[u.name] = 1;
        out.push(normalizeAlly(u));
    });
    return out;
}

/**
 * 只补缺，不覆盖：卡里给了血就用卡里的，没给才按层级基准。
 * 强行「按等级重算」会把玩家状态栏里的真实血量改掉。
 */
function normalizeAlly(spec) {
    const s = spec || {};
    const level = Math.max(1, Math.min(99, Math.round(Number(s.level) || 1)));
    const tier = Math.ceil(level / 4);
    const band = bandOf(level);
    const base = Math.round(8 + tier * 4);
    const hasAttrs = s.attrs && typeof s.attrs === 'object' && Object.keys(s.attrs).length;
    const hpOk = s.hp && Number(s.hp.max) > 0;
    const out = {
        id: s.id || ('ally:' + (s.name || '同伴')),
        appearance: appearanceOf(s),
        name: s.name || '同伴',
        side: 'ally',
        fromCard: s.fromCard === true,
        level,
        tier,
        attrs: hasAttrs ? s.attrs : {
            str: base, agi: Math.max(1, base - 2), con: Math.max(1, base - 1),
            int: Math.max(4, base - 6), spi: Math.max(4, base - 5),
        },
        hp: hpOk ? { cur: Number(s.hp.cur != null ? s.hp.cur : s.hp.max), max: Number(s.hp.max) }
            : { cur: band.hp, max: band.hp },
        skills: Array.isArray(s.skills) ? s.skills.slice() : [],
        mods: Array.isArray(s.mods) ? s.mods.slice() : [],
        lex: Array.isArray(s.lex) ? s.lex.slice() : (Array.isArray(s.equipLex) ? s.equipLex.slice() : []),
        items: Array.isArray(s.items) ? s.items.slice() : [],
        equip: Array.isArray(s.equip) ? s.equip.slice() : [],
    };
    if (s.mp && Number(s.mp.max) > 0) out.mp = { cur: Number(s.mp.cur), max: Number(s.mp.max) };
    if (s.sp && Number(s.sp.max) > 0) out.sp = { cur: Number(s.sp.cur), max: Number(s.sp.max) };
    if (Number.isFinite(Number(s.atk))) out.atk = Number(s.atk);
    if (Number.isFinite(Number(s.def))) out.def = Number(s.def);
    if (Number.isFinite(Number(s.hit))) out.hit = Number(s.hit);
    if (Number.isFinite(Number(s.eva))) out.eva = Number(s.eva);
    return out;
}

/** 资源池归一：{cur,max} / {当前,上限} / 纯数字都收；缺上限或非正数返回 null（交给默认值）。 */
function allyPoolOf(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number' || typeof v === 'string') {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? { cur: n, max: n } : null;
    }
    if (typeof v !== 'object') return null;
    const maxRaw = v.max != null ? v.max : (v['上限'] != null ? v['上限'] : v['最大值']);
    const max = Number(maxRaw);
    if (!Number.isFinite(max) || max <= 0) return null;
    const curRaw = v.cur != null ? v.cur : (v['当前'] != null ? v['当前'] : max);
    const curNum = Number(curRaw);
    const cur = Number.isFinite(curNum) ? curNum : max;
    return { cur: Math.max(0, Math.min(cur, max)), max };
}

function allyFiniteStat(v) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

/** 合并 equipment（信号单位字段）与 equip（卡内/引擎字段）；同引用、同内容只收一次。 */
function allyEquipOf(s) {
    const out = [];
    const seen = new Set();
    const add = list => {
        if (!Array.isArray(list)) return;
        for (const it of list) {
            if (!it || typeof it !== 'object') continue;
            let key = null;
            try { key = JSON.stringify(it); } catch (_) { key = null; }
            if (key != null) {
                if (seen.has(key)) continue;
                seen.add(key);
            } else if (out.includes(it)) continue;
            out.push(it);
        }
    };
    add(s.equip);
    add(s.equipment);
    return out;
}

/**
 * 临时友方（AI 现场生成的、卡里没有的角色）。
 * 与敌方同一套层级基准，但补足 attrs —— 信号里常常只给名字与等级。
 * 信号单位带的是 equipment / {cur,max} 资源；这里统一成引擎的 equip / mp / sp 形状，
 * 并把信号已给的面板数值（含 0）原样保留，只有缺失才回落层级基准。
 */
export function suggestAlly(spec) {
    const s = spec || {};
    const level = Math.max(1, Math.min(99, Math.round(Number(s.level) || 1)));
    const tier = Math.ceil(level / 4);
    const band = bandOf(level);
    const base = Math.round(8 + tier * 4);
    const attrs = (s.attrs && typeof s.attrs === 'object' && Object.keys(s.attrs).length) ? s.attrs : {
        str: base, agi: Math.max(1, base - 2), con: Math.max(1, base - 1),
        int: Math.max(4, base - 6), spi: Math.max(4, base - 5),
    };
    const atk = allyFiniteStat(s.atk), def = allyFiniteStat(s.def);
    const hit = allyFiniteStat(s.hit), eva = allyFiniteStat(s.eva);
    const out = {
        id: s.id || ('friend:' + (s.name || '友方')),
        appearance: appearanceOf(s),
        name: s.name || '友方',
        side: 'ally',
        fromAI: true,
        level,
        tier,
        attrs,
        // 有值就用信号给的值（包括 0），只有缺失才回落到层级基准。
        atk: atk != null ? atk : band.atk,
        def: def != null ? def : band.def,
        hit: hit != null ? hit : Math.round(tier * 3),
        eva: eva != null ? eva : Math.round(tier * 2),
        hp: allyPoolOf(s.hp) || { cur: band.hp, max: band.hp },
        skills: Array.isArray(s.skills) ? s.skills.slice() : [],
        mods: Array.isArray(s.mods) ? s.mods.slice() : [],
        lex: Array.isArray(s.lex) ? s.lex.slice() : (Array.isArray(s.equipLex) ? s.equipLex.slice() : []),
        items: Array.isArray(s.items) ? s.items.slice() : [],
        // 临时友方的信号单位带 equipment（不是 equip）；两份都收且不重复。
        equip: allyEquipOf(s),
    };
    // MP / SP 之前整段丢掉，临时友方开局就变成 0 资源；有就原样保留 {cur,max}。
    const mp = allyPoolOf(s.mp);
    const sp = allyPoolOf(s.sp);
    if (mp) out.mp = mp;
    if (sp) out.sp = sp;
    return out;
}

/**
 * 我方最多几个人（含主角）。
 * 卡里的队伍可能有十来个名字（随从、召唤物、编外人员都算），全拉上场既看不过来，
 * 也会让每一击的结算变成流水账。上限之外的按「卡内顺序靠后的」丢弃。
 */
export const MAX_ALLIES = 6;

/**
 * 组我方名单：主角必须在第 0 位，后面是卡内队友、再后面是 AI 临时友方。
 * 同名只留第一个（卡内队友优先于 AI 现编的同名 NPC）。
 */
function buildAllies(hero, opts) {
    if (Array.isArray(opts.allies) && opts.allies.length) {
        // 调试/测试显式传入完整数组：只做去重，不改来源
        const list = opts.allies.slice();
        const first = list.shift();
        return dedupeAllies([first || hero].concat(list), hero.name);
    }
    const card = partyFighters(hero.name);
    const temp = (opts.friends || []).map(suggestAlly);
    return dedupeAllies([hero].concat(card, temp), hero.name);
}

function dedupeAllies(list, heroName) {
    const seen = {};
    if (heroName) seen[heroName] = 1;
    const out = [];
    list.forEach((f, i) => {
        if (!f) return;
        const n = String(f.name || '');
        if (i > 0 && n && seen[n]) return;
        if (i > 0 && n) seen[n] = 1;
        out.push(f);
    });
    // 第 0 位必须是主角：哪怕调用方把队友排在前面
    const hi = out.findIndex(f => f && f.id === 'hero');
    if (hi > 0) { const [h] = out.splice(hi, 1); out.unshift(h); }
    // 人数上限：主角永远保留，其余按顺序截断
    return out;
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
        appearance: appearanceOf(s),
        name: s.name || '敌人',
        boss: s.boss === true || s.isBoss === true,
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
        hp: (() => {
            const rawHp = s.hp && typeof s.hp === 'object'
                ? Number(s.hp.max || s.hp.cur || 0)
                : Number(s.hp);
            const v = rawHp || hpBand;
            return { cur: v, max: v };
        })(),
        skills: s.skills || [],
        items: Array.isArray(s.items) ? s.items.slice() : [],
        lex: Array.isArray(s.lex) ? s.lex.slice() : [],
        equip: Array.isArray(s.equip) ? s.equip.slice() : [],
        _coef: coef,
    };
}

/**
 * 独立逃跑检定（调试用）。
 *
 * 公式与卡内「逃跑」动作牌完全一致：d20 + 敏捷 > 12 + 目标敏捷。
 * 本地算，不问 AI（核心原则第 1 条）。
 * 注意：玩家「没点交战牌直接回复」的自动路径不调用它 —— 那条路现在只把
 * 战牌固定在触发楼层并切到「逃跑」态，不丢弃待战；删掉回复后入口会回来。
 *
 * @returns {{ok:boolean, escape?:boolean, line?:string, reason?:string}}
 */
export function attemptFlee() {
    const p = getPendingEncounter();
    // 测试战斗进行中不挡逃跑检定：它跟正文那场待战是两回事。
    if (isBattlingV7() && !isTestBattleV7()) return { ok: false, reason: 'in-battle' };
    if (!p || !Array.isArray(p.enemies) || !p.enemies.length) return { ok: false, reason: 'no-signal' };

    const hero = heroFighter();
    if (!hero) return { ok: false, reason: 'no-hero' };

    const agiOf = (f, fallback) => {
        const a = (f && f.attrs) || {};
        const v = a.agi != null ? a.agi : (a['敏捷'] != null ? a['敏捷'] : null);
        return v == null ? fallback : (Number(v) || 0);
    };
    const heroAgi = agiOf(hero, 0);
    const foeAgi = p.enemies.reduce((m, e) => Math.max(m, agiOf(e, Math.ceil((Number(e.level) || 1) / 2))), 0);
    const dc = 12 + foeAgi;
    const d20 = 1 + Math.floor(Math.random() * 20);
    const total = heroAgi + d20;
    const escape = total > dc;

    const line = '逃跑检定：敏捷 ' + heroAgi + ' + d20 ' + d20 + ' = ' + total + ' ／ DC ' + dc
        + ' → ' + (escape ? '成功' : '失败');
    try {
        queueSection('battle', [escape
            ? ('玩家未进入战斗，尝试脱离：' + line + '。脱离成功，玩家已离开战场，敌人未能拦住。')
            : ('玩家未进入战斗，尝试脱离：' + line + '。脱离失败，敌人拦住了退路，战斗仍可开始。')]);
    } catch (e) { lastError = String(e && e.message || e); }

    return { ok: true, escape, line, total, dc };
}

/* ============================ v7 真实战斗 ============================ */

/** 旧接口存档对象与 v7 引擎对象之间只做形状转换，不重算数值。 */
function toV7Unit(spec, side, pos) {
    const s = spec || {};
    const attrs = (typeof Combat.normAttrs === 'function') ? Combat.normAttrs(s.attrs) : (s.attrs || {});
    return {
        id: String(s.id || s.name || (side + ':' + pos)),
        appearance: appearanceOf(s),
        name: String(s.name || '无名者'),
        side,
        boss: s.boss === true || s.isBoss === true,
        pos: Math.max(1, Math.round(Number(s.pos) || pos)),
        level: Math.max(1, Math.round(Number(s.level) || 1)),
        attrs,
        hp: s.hp && Number(s.hp.max) > 0
            ? { cur: Number(s.hp.cur != null ? s.hp.cur : s.hp.max), max: Number(s.hp.max) }
            : undefined,
        mp: s.mp && Number(s.mp.max) > 0 ? { cur: Number(s.mp.cur), max: Number(s.mp.max) } : undefined,
        sp: s.sp && Number(s.sp.max) > 0 ? { cur: Number(s.sp.cur), max: Number(s.sp.max) } : undefined,
        atk: Number(s.atk) || 0,
        def: Number(s.def) || 0,
        hit: Number(s.hit) || 0,
        eva: Number(s.eva) || 0,
        lex: Array.isArray(s.lex) ? s.lex.slice() : [],
        skills: Array.isArray(s.skills) ? s.skills.slice() : [],
        items: Array.isArray(s.items) ? s.items.slice() : [],
        equip: Array.isArray(s.equip) ? s.equip.slice() : Array.isArray(s.equipment) ? s.equipment.slice() : [],
        fromCard: s.fromCard === true,
        fromAI: s.fromAI === true,
    };
}
/**
 * 落盘当前战斗。
 * 测试战斗（battleV7.test）一律不落盘：它既不该在刷新后「复活」，
 * 也不能把存档里那场真实战斗的进度覆盖掉。
 */
function saveV7() {
    if (battleV7 && battleV7.test) return;
    try { if (persistV7) persistV7(battleV7); } catch (_) { /* noop */ }
}
/** 当前这场是不是「战斗测试」页开出来的测试战斗。 */
export function isTestBattleV7() { return !!(battleV7 && battleV7.test); }
function heroV7() {
    const list = battleV7 && Array.isArray(battleV7.allies) ? battleV7.allies : [];
    return list.find(f => f && f.id === 'hero') || list[0] || null;
}
export function getBattleStateV7() { return battleV7; }
export function isBattlingV7() { return !!battleV7 && !battleV7.over; }
export function v7Hero() { return heroV7(); }

/**
 * 开一场 v7 战斗。角色/队友/敌人沿用旧接线已经整理好的单位来源；
 * 技能、装备词条、消耗品直接挂在角色 UI 快照上，由新引擎读取。
 *
 * opts.test = true 时是「战斗测试」页开出来的测试战斗，完全隔离：
 *   不读角色快照（hero/allies/enemies 必须由调用方给全）、
 *   不落盘、不动正文战牌、收战不写 MVU / 不入注入队列 / 不进战报记录。
 */
export function startBattleV7(opts = {}) {
    const wantTest = !!opts.test;
    if (battleV7 && !battleV7.over) {
        return { ok: false, reason: battleV7.test ? 'in-test' : 'in-battle' };
    }
    // 真实战斗的残局（已分胜负但还没收战）不能被测试战斗顶掉：
    // 收战要写回生命、记战报、扣消耗品，顶掉就全丢了。
    if (wantTest && battleV7 && !battleV7.test) return { ok: false, reason: 'in-battle' };
    const hero = opts.hero || heroFighter();
    if (!hero) { lastError = 'no-hero'; return { ok: false, reason: 'no-hero' }; }
    const enemies = (opts.enemies || []).slice(0, MAX_UNITS).map(e => (e && e.attrs ? e : suggestEnemy(e)));
    if (!enemies.length) { lastError = 'no-enemies'; return { ok: false, reason: 'no-enemies' }; }
    let allies = buildAllies(hero, opts);
    if (!wantTest && snapFn) {
        const live = snapFn();
        const known = new Set((live?.roster || []).map(r=>r.name));
        const current = new Map((live?.party || []).map(f=>[f.name,f]));
        const foes = new Set(enemies.map(f=>f.name));
        allies = allies.flatMap((f,i)=>{
            if (!i || f.id==='hero') return [f];
            if (foes.has(f.name)) return [];
            if (!known.has(f.name) && !f.fromCard) return [f];
            const fresh = current.get(f.name);
            return fresh ? [{...normalizeAlly(fresh),pos:f.pos}] : [];
        });
    }
    const temporary = (u,i) => i > 0 && u.fromAI && !u.fromCard;
    allies = allies.filter((u,i)=>!temporary(u,i)).slice(0,MAX_ALLIES)
        .concat(allies.filter(temporary).slice(0,MAX_FRIENDS));
    // Same display names may share art, but never share a battle target.
    const ids=new Set();
    const unit=(f,side,i)=>{
        const u=toV7Unit(f,side,i+1);
        if(wantTest && side==='enemy' && f.clusterSize>1 && u.hp){
            u.clusterSize=Math.min(30,Math.floor(f.clusterSize));
            u.hp={cur:u.hp.cur*u.clusterSize,max:u.hp.max*u.clusterSize};
        }
        while(ids.has(u.id))u.id=side+':'+(i+1)+':'+u.id;
        ids.add(u.id);
        return u;
    };
    battleV7 = CombatV7.createBattle({
        name: opts.name || '遭遇战',
        seed: opts.seed || (Date.now() + '#' + enemies.map(e => e.name).join(',')),
        allies: allies.map((f, i) => unit(f, 'ally', i)),
        enemies: enemies.map((f, i) => unit(f, 'enemy', i)),
        focusFire: opts.focusFire || '',
        tactic: opts.tactic || 'focus',
    });
    if (wantTest) {
        battleV7.test = true;
        battleV7.lab = { manual: opts.manual === true, scene: String(opts.scene || ''), world: opts.world !== false, portraits: opts.portraits !== false };
    }
    lastError = '';
    saveV7();
    if (!wantTest) {
        setBoard({
            kind: 'fighting', at: Date.now(), name: battleV7.name, v7: true, test: false,
            enemies: (battleV7.enemies || []).map(e => ({ name: e.name, level: e.level })),
            // 交战牌固定在触发楼层：开战后待战会被清掉，楼层锚点必须跟着战牌走。
            floor: Number.isInteger(opts.floor) ? opts.floor : null,
            sendDate: opts.sendDate ?? null,
            raw: opts.raw ?? '',
        });
    }
    return { ok: true, state: battleV7, test: wantTest };
}

/** 没给单位时的兜底测试角色（控制台 / 旧测试用；战斗测试页会自己给全）。 */
function defaultTestHero() {
    // 测试入口固定用测试角色：真实角色当前 HP 可能已是 0（刚倒地/存档残留），
    // 拿它做测试会在第一次敌方行动就直接全灭，测不到牌和界面。
    return {
        id: 'hero',
        name: '测试者',
        side: 'ally',
        level: 6,
        attrs: { str: 60, agi: 45, con: 45, int: 35, spi: 35 },
        hp: { cur: 2400, max: 2400 },
        mp: { cur: 800, max: 800 },
        sp: { cur: 600, max: 600 },
        atk: 180,
        def: 160,
        hit: 18,
        eva: 6,
        lex: [
            { id: 'FLAT_DMG', lv: 3 },
            { id: 'CHECKUP_STR', lv: 3 },
            { id: 'RESIST_UP', lv: 3 },
        ],
        skills: [
            {
                name: '试炼重击', kind: 'atk', quality: '稀有', power: 320, pct: 1,
                target: '单体敌方', effectText: '［100%物理伤害］［附加3级额外固定伤害］',
            },
            {
                name: '霜环', kind: 'atk', quality: '史诗', power: 180, pct: 0.6,
                target: '全体敌方', aoe: true, effectText: '［60%冰冷伤害］',
            },
            {
                name: '铁壁', kind: 'act', quality: '优良', target: 'self',
                effectText: '［自身］［获得3级坚固］［持续2回合］',
            },
        ],
        items: [
            { name: '止血膏', kind: 'heal', item: true, heal: 260, mp: 0, sp: 0, uses: 2, target: 'ally', effectText: '恢复260点生命' },
        ],
    };
}
function defaultTestEnemies() {
    return [
        {
            name: '测试守卫', level: 5, attrs: { str: 30, agi: 15, con: 25, int: 10, spi: 10 },
            hp: { cur: 1800, max: 1800 }, atk: 120, def: 180, hit: 8, eva: 2,
        },
        {
            name: '测试游魂', level: 6, attrs: { str: 15, agi: 25, con: 15, int: 30, spi: 30 },
            hp: { cur: 1200, max: 1200 }, atk: 150, def: 100, hit: 12, eva: 8,
        },
        {
            name: '测试巨兽', level: 7, attrs: { str: 45, agi: 10, con: 40, int: 8, spi: 8 },
            hp: { cur: 3600, max: 3600 }, atk: 210, def: 260, hit: 7, eva: 1,
        },
    ];
}

/**
 * 设置页「战斗测试」入口：不需要 BATTLE_SIGNAL，也**不读角色面板**。
 *
 * 单位来源三选一（优先级从高到低）：
 *   opts.units = { hero, allies:[...含主角], enemies:[...] }   ← 战斗测试页给全
 *   opts.hero / opts.allies / opts.enemies                      ← 调试脚本
 *   内置兜底测试角色                                            ← 控制台直接调
 *
 * 全程隔离：不落盘、不动正文战牌、收战不写 MVU / 不入注入队列 / 不进战报记录。
 */
export function startTestBattleV7(opts = {}) {
    const u = opts.units || null;
    const hero = (u && u.hero) || opts.hero || defaultTestHero();
    const allies = (u && Array.isArray(u.allies) && u.allies.length) ? u.allies
        : (Array.isArray(opts.allies) && opts.allies.length) ? opts.allies
            : [hero];
    const enemies = (u && Array.isArray(u.enemies) && u.enemies.length) ? u.enemies
        : (Array.isArray(opts.enemies) && opts.enemies.length) ? opts.enemies
            : defaultTestEnemies();
    const r = startBattleV7({
        ...opts,
        hero,
        allies,
        enemies,
        name: opts.name || '测试遭遇 · 手动战斗',
        test: true,
    });
    if (r.ok) r.test = true;
    return r;
}
export function startPendingBattleV7(opts = {}) {
    if (battleV7 && !battleV7.over) {
        return { ok: false, reason: battleV7.test ? 'in-test' : 'in-battle' };
    }
    const p = getPendingEncounter();
    if (!p || !Array.isArray(p.enemies) || !p.enemies.length) return { ok: false, reason: 'no-signal' };
    const r = startBattleV7({
        ...opts,
        enemies: p.enemies,
        friends: (Array.isArray(opts.friends) && opts.friends.length) ? opts.friends : (p.allies || []),
        name: opts.name || '遭遇战',
        floor: Number.isInteger(p.floor) ? p.floor : opts.floor,
        sendDate: p.sendDate ?? opts.sendDate ?? null,
        raw: p.raw ?? opts.raw ?? '',
    });
    if (r.ok) {
        clearPendingEncounter();
        persistPending(null);
    }
    return r;
}
function controllerV7() {
    if (battleV7?.test && battleV7.lab?.manual)
        return [...battleV7.allies,...battleV7.enemies].find(u=>u.id===battleV7.activeId);
    return heroV7();
}
export function cardsV7() {
    const h = controllerV7();
    return h ? CombatV7.cardsOf(h) : [];
}
export function playCardV7(card, targetIds) {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
    if (battleV7.over) return { ok: false, reason: 'already-over' };
    if (!controllerV7() || controllerV7().id !== battleV7.activeId) return {ok:false,reason:'not-player-turn'};
    const r = CombatV7.playCard(battleV7, battleV7.activeId, card, targetIds);
    if (r.ok) saveV7();
    return r;
}
export function skipV7() {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
    if (!controllerV7() || controllerV7().id !== battleV7.activeId) return {ok:false,reason:'not-player-turn'};
    CombatV7.skipTurn(battleV7); saveV7();
    return { ok: true, state: battleV7 };
}
/** 只让当前单位走一次 AI（不把整场跑完）。 */
export function stepAIV7() {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
    if (battleV7.over) return { ok: false, reason: 'already-over' };
    const before = battleV7.activeId;
    const r = CombatV7.autoAct(battleV7);
    if (r && r.ok !== false) saveV7();
    return { ok: !!(r && r.ok !== false), state: battleV7, before, after: battleV7.activeId };
}
export function autoV7() {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
    if (battleV7.over) return { ok: false, reason: 'already-over' };
    let n = 0;
    while (battleV7 && !battleV7.over && n++ < 100) {
        const r = CombatV7.autoAct(battleV7);
        if (!r || r.ok === false) break;
    }
    saveV7();
    return { ok: true, state: battleV7 };
}
export function setV7Focus(id) {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
    battleV7.focusFire = String(id || '');
    saveV7();
    return { ok: true, focusFire: battleV7.focusFire };
}
export function setV7Tactic(t) {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
    battleV7.tactic = (t === 'spread' || t === 'guard') ? t : 'focus';
    saveV7();
    return { ok: true, tactic: battleV7.tactic };
}
/**
 * 指定某个队友的支援目标（优先于集火）。传空 targetId = 取消。
 * 与引擎 aiTargetIds 的 support 分支同口径：只在可达窗口里生效。
 */
export function setV7Support(allyId, targetId) {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
    if (!battleV7.support || typeof battleV7.support !== 'object') battleV7.support = {};
    const a = String(allyId || '');
    if (!a) return { ok: false, reason: 'no-ally' };
    if (targetId) battleV7.support[a] = String(targetId);
    else delete battleV7.support[a];
    saveV7();
    return { ok: true, support: { ...battleV7.support } };
}
/**
 * 调整我方站位：只换 pos，不动先攻顺序。
 * 单体技能的可达窗口按 pos 排序取前 3 名存活，所以换位立刻生效。
 */
export function reorderV7(id, dir) {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
    const list = (battleV7.allies || []).filter(f => f && f.alive).slice().sort((a, b) => (a.pos || 0) - (b.pos || 0));
    const i = list.findIndex(f => f.id === id);
    const j = i + (Number(dir) < 0 ? -1 : 1);
    if (i < 0) return { ok: false, reason: 'not-found' };
    if (j < 0 || j >= list.length) return { ok: false, reason: 'edge' };
    const tmp = list[i].pos;
    list[i].pos = list[j].pos;
    list[j].pos = tmp;
    saveV7();
    return { ok: true, order: (battleV7.allies || []).slice().sort((a, b) => (a.pos || 0) - (b.pos || 0)).map(f => f.id) };
}
/** 我方战果统计（结算面板 / 角色页用）。 */
export function statV7() {
    const s = battleV7 && battleV7.stat;
    return s ? { ...s } : null;
}
/** 敌方意图预告：[{ id, name, intent, kind }] */
export function intentsV7() {
    if (!battleV7) return [];
    return (battleV7.enemies || []).filter(f => f && f.alive).map(f => ({
        id: f.id, name: f.name, intent: f.intent || '', kind: f.intentKind || 'idle', card: f.intentCard || '',
    }));
}
/** 当前生效的光环（含装备光环与技能光环）。 */
export function aurasV7() {
    if (!battleV7 || !Array.isArray(battleV7.auras)) return [];
    return battleV7.auras.map(a => ({ ...a, entries: (a.entries || []).map(x => ({ ...x })) }));
}
export function finishBattleV7(opts = {}) {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
    if (!battleV7.over) CombatV7.finish(battleV7, opts.outcome || '停战');
    const testing = !!battleV7.test;
    const text = CombatV7.report(battleV7);
    let queued = false;
    if (text && opts.silent !== true && !testing) {
        try { queued = queueSection('battle', [text]); } catch (e) { lastError = String(e && e.message || e); }
    }
    if (!testing) {
        try {
            const h = heroV7();
            if (commitFn && h) commitFn([h]);
        } catch (e) { lastError = String(e && e.message || e); }
        try {
            const rec = recordOf(battleV7, { report: text, scene: battleV7.name || '' });
            Promise.resolve(pushBattleRecord(rec)).catch(() => {});
        } catch (e) { lastError = String(e && e.message || e); }
        try {
            const uses = Array.isArray(battleV7.itemUses) ? battleV7.itemUses : [];
            if (uses.length && consumeFn) consumeFn(uses);
            battleV7.itemUses = [];
        } catch (e) { lastError = String(e && e.message || e); }
    }
    const outcome = String(battleV7.outcome || opts.outcome || '战斗结束');
    const aliveFoes = (battleV7.enemies || []).filter(e => e && e.alive).length;
    if (!testing) {
        setBoard({
            kind: 'result', at: Date.now(), outcome, v7: true, test: false,
            win: aliveFoes === 0, report: text || '',
            enemies: (battleV7.enemies || []).map(e => ({ name: e.name, level: e.level })),
        });
    }
    battleV7 = null;
    if (!testing) saveV7();     // 测试战斗：不落盘，存档里那场真实战斗原样不动
    return { ok: true, report: text, queued, outcome, test: testing };
}
export function abortBattleV7() {
    const testing = !!(battleV7 && battleV7.test);
    const name = battleV7 ? battleV7.name : '';
    battleV7 = null;
    if (!testing) {
        saveV7();
        setBoard({ kind: 'pending', at: Date.now(), name, resumed: true, v7: true });
    }
    return { ok: true, test: testing };
}
export function getV7Diag() {
    return {
        active: !!battleV7,
        over: !!(battleV7 && battleV7.over),
        test: !!(battleV7 && battleV7.test),
        round: battleV7 ? battleV7.round : 0,
        activeId: battleV7 ? battleV7.activeId : '',
        allies: battleV7 ? battleV7.allies.length : 0,
        enemies: battleV7 ? battleV7.enemies.length : 0,
        lastError,
    };
}
export { v7Hero as heroV7 };

export function isBattling() { return isBattlingV7(); }

export default {
    installCombatLink, heroFighter, suggestEnemy, isBattling, attemptFlee,
    isLegacyAutoFleeBoard,
    // v2.17 单位来源
    partyFighters, suggestAlly,
    // v7 真实战斗页
    startBattleV7, startPendingBattleV7, startTestBattleV7, getBattleStateV7, isBattlingV7,
    isTestBattleV7,
    heroV7, cardsV7, playCardV7, skipV7, autoV7, setV7Focus, setV7Tactic,
    finishBattleV7, abortBattleV7, getV7Diag, stepAIV7,
};
