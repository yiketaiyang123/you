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
import CombatV7 from '../src/combat-v7.js';
import { recordOf, pushBattleRecord } from './battle_log.js';
import { queueSection } from './injector.js';
import { BANDS, bandOf, getPendingEncounter, clearPendingEncounter, setPendingEncounter, parseBattleSignal } from './battle_signal.js';

let battle = null;         // 旧 v2.1 遭遇（旧测试与旧 API 保留，不再给新战斗页）
let battleV7 = null;       // v7 真实战斗页状态
let persist = null;        // (v) => void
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

/** @param {object} deps { load(), save(v), snapshot(), commit(allies), getPack() } */
export function installCombatLink(deps = {}) {
    if (installed) {
        // 允许热更新依赖：玩家重新解析世界规则后，刻度要立刻生效，
        // 但战斗状态不能被重置（重装一次就丢了打到一半的局）。
        if (typeof deps.getPack === 'function') packRef = deps.getPack;
        if (typeof deps.snapshot === 'function') snapFn = deps.snapshot;
        if (typeof deps.commit === 'function') commitFn = deps.commit;
        if (typeof deps.consume === 'function') consumeFn = deps.consume;
        if (typeof deps.save === 'function') persist = deps.save;
        if (typeof deps.boardSave === 'function') boardSave = deps.boardSave;
        if (typeof deps.pendingSave === 'function') pendingSave = deps.pendingSave;
        return { ok: true, already: true };
    }
    persist = typeof deps.save === 'function' ? deps.save : null;
    snapFn = typeof deps.snapshot === 'function' ? deps.snapshot : null;
    commitFn = typeof deps.commit === 'function' ? deps.commit : null;
    consumeFn = typeof deps.consume === 'function' ? deps.consume : null;
    packRef = typeof deps.getPack === 'function' ? deps.getPack : null;
    boardSave = typeof deps.boardSave === 'function' ? deps.boardSave : null;
    pendingSave = typeof deps.pendingSave === 'function' ? deps.pendingSave : null;
    try { board = typeof deps.boardLoad === 'function' ? (deps.boardLoad() || null) : null; } catch (_) { board = null; }
    try { battle = normalizeBattle(typeof deps.load === 'function' ? deps.load() : null); } catch (e) { battle = null; }
    try { battleV7 = typeof deps.loadV7 === 'function' ? (deps.loadV7() || null) : null; } catch (e) { battleV7 = null; }
    installed = true;
    return { ok: true };
}

/** 切聊天时复位战斗接线：进行中的战斗、战牌与待战都不能跨聊天。 */
export function resetCombatLink() {
    battle = null;
    battleV7 = null;
    persist = null;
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
    if (!Array.isArray(b.itemUses)) b.itemUses = [];
    b.allies.concat(b.enemies).forEach(f => {
        if (!f) return;
        if (!f.cd) f.cd = {};
        if (!f.uses) f.uses = {};
        if (f.guardBeat == null) f.guardBeat = -1;
        // v2.5 新增字段：旧存档没有它们，缺一个就会在结算时崩在 undefined 上
        if (f.shield == null) f.shield = 0;
        if (!Array.isArray(f.status)) f.status = [];
        if (!Array.isArray(f.mods)) f.mods = [];
        if (!Array.isArray(f.items)) f.items = [];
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
    if (r.ok) { setPendingEncounter(r, text); persistPending(r); }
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
    const r = startBattle({
        ...opts,
        enemies: p.enemies,
        // 信号里的临时友方（AI 现场生成）；显式传 friends 时以调用方为准
        friends: (Array.isArray(opts.friends) && opts.friends.length) ? opts.friends : (p.allies || []),
        name: opts.name || '遭遇战',
    });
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
    };
}

/**
 * 一场战斗里的主角（v2.17）。
 * 以前各处都写 `battle.allies[0]`，一旦有队友加入，「第 0 个还一定是玩家吗」
 * 就变成隐性约定。统一从这里取，配牌 / 卡池 / 写回都不会认错人。
 */
export function heroIn(st) {
    const list = (st && Array.isArray(st.allies)) ? st.allies : [];
    return list.find(f => f && f.id === 'hero') || list[0] || null;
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
    const seen = {};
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
    };
    if (s.mp && Number(s.mp.max) > 0) out.mp = { cur: Number(s.mp.cur), max: Number(s.mp.max) };
    if (s.sp && Number(s.sp.max) > 0) out.sp = { cur: Number(s.sp.cur), max: Number(s.sp.max) };
    if (Number.isFinite(Number(s.atk))) out.atk = Number(s.atk);
    if (Number.isFinite(Number(s.def))) out.def = Number(s.def);
    if (Number.isFinite(Number(s.hit))) out.hit = Number(s.hit);
    if (Number.isFinite(Number(s.eva))) out.eva = Number(s.eva);
    return out;
}

/**
 * 临时友方（AI 现场生成的、卡里没有的角色）。
 * 与敌方同一套层级基准，但补足 attrs —— 信号里常常只给名字与等级。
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
    return {
        id: s.id || ('friend:' + (s.name || '友方')),
        name: s.name || '友方',
        side: 'ally',
        fromAI: true,
        level,
        tier,
        attrs,
        atk: Number(s.atk) || band.atk,
        def: Number(s.def) || band.def,
        hit: Number(s.hit) || Math.round(tier * 3),
        eva: Number(s.eva) || Math.round(tier * 2),
        hp: (s.hp && Number(s.hp.max) > 0)
            ? { cur: Number(s.hp.cur != null ? s.hp.cur : s.hp.max), max: Number(s.hp.max) }
            : { cur: band.hp, max: band.hp },
        skills: Array.isArray(s.skills) ? s.skills.slice() : [],
        mods: Array.isArray(s.mods) ? s.mods.slice() : [],
        lex: Array.isArray(s.lex) ? s.lex.slice() : [],
        items: Array.isArray(s.items) ? s.items.slice() : [],
    };
}

/**
 * 我方最多几个人（含主角）。
 * 卡里的队伍可能有十来个名字（随从、召唤物、编外人员都算），全拉上场既看不过来，
 * 也会让每一击的结算变成流水账。上限之外的按「卡内顺序靠后的」丢弃。
 */
export const MAX_ALLIES = 5;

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
    return out.length > MAX_ALLIES ? out.slice(0, MAX_ALLIES) : out;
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
        _coef: coef,
    };
}

/**
 * 开一场战斗。
 *
 * v2.17 单位来源（用户 2026-12-11 定）：
 *   主角      heroFighter()      ← 插件角色页快照（含装备词条与技能）
 *   卡内队友  partyFighters()    ← MVU 队伍容器，数值即玩家在状态栏看到的
 *   临时友方  opts.friends[]     ← 正文 AI 现场生成（已由信号层夹紧）
 *   敌人      opts.enemies[]     ← 正文 AI 现场生成（已由信号层夹紧）
 *
 * @param {object} opts { enemies:[{name,level,...}], friends?:[{name,level}], name, seed, allies? }
 *   allies 仅在调试/测试时显式传入完整名单（第 0 位当主角），正常流程不要用它。
 */
export function startBattle(opts = {}) {
    const hero = heroFighter();
    if (!hero) { lastError = 'no-hero'; return { ok: false, reason: 'no-hero' }; }
    const enemies = (opts.enemies || []).map(e => (e && e.attrs ? e : suggestEnemy(e)));
    if (!enemies.length) { lastError = 'no-enemies'; return { ok: false, reason: 'no-enemies' }; }

    const allies = buildAllies(hero, opts);

    battle = Combat.buildEncounter({
        name: opts.name || '遭遇战',
        seed: opts.seed || (Date.now() + '#' + enemies.map(e => e.name).join(',')),
        allies,
        enemies,
        tactic: opts.tactic || 'focus',
        scale: scaleOf(),      // 这张卡的评级表 / 层级系数 / 减伤分母
    });
    save();
    lastError = '';
    setBoard({
        kind: 'fighting', at: Date.now(), name: battle.name,
        enemies: (battle.enemies || []).map(e => ({ name: e.name, level: e.level })),
    });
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

    // 经验按世界规则包的成长规则算（不是插件自己拍的数字）
    try {
        let pg = null;
        try { pg = packRef ? (packRef() || {}).progression : null; } catch (_) { pg = null; }
        const exp = Combat.expFromBattle(battle, pg);
        if (exp > 0) battle.rewards = Object.assign({}, battle.rewards || {}, { exp });
    } catch (_) { /* noop */ }

    const text = Combat.report(battle);
    let queued = false;
    if (text && opts.silent !== true) {
        try { queued = queueSection('battle', [text]); } catch (e) { lastError = String(e && e.message || e); }
    }
    // 只写主角的 HP/MP/SP。
    // 队友（卡内）与临时友方（AI 生成）的当前值不在这份 stat_data 的主角落上：
    // 硬写会造出幽灵字段，卡脚本解析到未知键可能整楼报错。
    try {
        const h = heroIn(battle);
        if (commitFn && h) commitFn([h]);
    } catch (e) { lastError = String(e && e.message || e); }
    // 存档一条战斗记录（插件页的「战斗记录」用它渲染结算面板）
    try {
        const rec = recordOf(battle, {
            scene: battle.scene || opts.scene || '',
            report: text,
            exp: battle.rewards && battle.rewards.exp,
            loot: battle.rewards && battle.rewards.loot,
        });
        // finishBattle 是同步接口（调用方直接读返回值），所以这里不 await：
        // 记录写盘失败不影响收战结果，最多丢一条历史。
        Promise.resolve(pushBattleRecord(rec)).catch(() => {});
    } catch (e) { lastError = String(e && e.message || e); }
    // 用掉的消耗品：收战统一扣数量（战斗中途写 MVU 会和战斗副本打架）
    try {
        const uses = Array.isArray(battle.itemUses) ? battle.itemUses : [];
        if (uses.length && consumeFn) consumeFn(uses);
        battle.itemUses = [];
    } catch (e) { lastError = String(e && e.message || e); }

    const done = { report: text, state: battle, queued };
    // 结果牌：玩家打完就把「胜利 / 失败 + 战报」留在原地，点开就能看。
    const outcome = String(battle.outcome || opts.outcome || '战斗结束');
    const aliveFoes = (battle.enemies || []).filter(e => e && e.alive).length;
    setBoard({
        kind: 'result', at: Date.now(), outcome,
        win: aliveFoes === 0, report: text || '',
        enemies: (battle.enemies || []).map(e => ({ name: e.name, level: e.level })),
    });
    persistPending(null);          // 这场已经结算，待战作废
    battle = null;
    save();
    return { ok: true, ...done };
}

export function abortBattle() {
    // 放弃 ≠ 打完：待战恢复成「可再次进入」，牌子继续挂着
    const name = battle ? battle.name : '';
    battle = null;
    save();
    setBoard({ kind: 'pending', at: Date.now(), name, resumed: true });
    return { ok: true };
}

/**
 * 逃跑检定（玩家没点交战牌就直接回复时由事件层调用）。
 *
 * 公式与卡内「逃跑」动作牌完全一致：d20 + 敏捷 > 12 + 目标敏捷。
 * 本地算，不问 AI（核心原则第 1 条）。
 *
 * @returns {{ok:boolean, escape?:boolean, line?:string, reason?:string}}
 */
export function attemptFlee() {
    const p = getPendingEncounter();
    if (battle) return { ok: false, reason: 'in-battle' };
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

    if (escape) {
        clearPendingEncounter();
        persistPending(null);
        setBoard({ kind: 'result', at: Date.now(), outcome: '已脱离战斗', win: false, escaped: true, report: line });
    }
    return { ok: true, escape, line, total, dc };
}

export function getBattleState() { return battle; }

/* ============================ v7 真实战斗 ============================ */

/** 旧接口存档对象与 v7 引擎对象之间只做形状转换，不重算数值。 */
function toV7Unit(spec, side, pos) {
    const s = spec || {};
    const attrs = (typeof Combat.normAttrs === 'function') ? Combat.normAttrs(s.attrs) : (s.attrs || {});
    return {
        id: String(s.id || s.name || (side + ':' + pos)),
        name: String(s.name || '无名者'),
        side,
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
        fromCard: s.fromCard === true,
        fromAI: s.fromAI === true,
    };
}
function saveV7() {
    try { if (persistV7) persistV7(battleV7); } catch (_) { /* noop */ }
}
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
 */
export function startBattleV7(opts = {}) {
    if (battleV7 && !battleV7.over) return { ok: false, reason: 'in-battle' };
    const hero = opts.hero || heroFighter();
    if (!hero) { lastError = 'no-hero'; return { ok: false, reason: 'no-hero' }; }
    const enemies = (opts.enemies || []).map(e => (e && e.attrs ? e : suggestEnemy(e)));
    if (!enemies.length) { lastError = 'no-enemies'; return { ok: false, reason: 'no-enemies' }; }
    const allies = buildAllies(hero, opts);
    battleV7 = CombatV7.createBattle({
        name: opts.name || '遭遇战',
        seed: opts.seed || (Date.now() + '#' + enemies.map(e => e.name).join(',')),
        allies: allies.map((f, i) => toV7Unit(f, 'ally', i + 1)),
        enemies: enemies.map((f, i) => toV7Unit(f, 'enemy', i + 1)),
        focusFire: opts.focusFire || '',
        tactic: opts.tactic || 'focus',
    });
    if (opts.test) battleV7.test = true;
    lastError = '';
    saveV7();
    setBoard({
        kind: 'fighting', at: Date.now(), name: battleV7.name, v7: true, test: !!opts.test,
        enemies: (battleV7.enemies || []).map(e => ({ name: e.name, level: e.level })),
    });
    return { ok: true, state: battleV7 };
}

/**
 * 设置页「测试对战」入口：不需要 BATTLE_SIGNAL。
 * 有真实角色快照时用真实角色；没有时给一套完整测试角色，保证功能能手动验。
 */
export function startTestBattleV7(opts = {}) {
    // 测试入口固定用测试角色：真实角色当前 HP 可能已是 0（刚倒地/存档残留），
    // 拿它做测试会在第一次敌方行动就直接全灭，测不到牌和界面。
    const testHero = {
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
    const enemies = opts.enemies || [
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
    const r = startBattleV7({
        ...opts,
        hero: testHero,
        allies: [testHero],
        enemies,
        name: opts.name || '测试遭遇 · 手动战斗',
        test: true,
    });
    if (r.ok) r.test = true;
    return r;
}
export function startPendingBattleV7(opts = {}) {
    if (battleV7 && !battleV7.over) return { ok: false, reason: 'in-battle' };
    const p = getPendingEncounter();
    if (!p || !Array.isArray(p.enemies) || !p.enemies.length) return { ok: false, reason: 'no-signal' };
    const r = startBattleV7({
        ...opts,
        enemies: p.enemies,
        friends: (Array.isArray(opts.friends) && opts.friends.length) ? opts.friends : (p.allies || []),
        name: opts.name || '遭遇战',
    });
    if (r.ok) clearPendingEncounter();
    return r;
}
export function cardsV7() {
    const h = heroV7();
    return h ? CombatV7.cardsOf(h) : [];
}
export function playCardV7(card, targetIds) {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
    if (battleV7.over) return { ok: false, reason: 'already-over' };
    const r = CombatV7.playCard(battleV7, battleV7.activeId, card, targetIds);
    if (r.ok) saveV7();
    return r;
}
export function skipV7() {
    if (!battleV7) return { ok: false, reason: 'no-battle' };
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
    setBoard({
        kind: 'result', at: Date.now(), outcome, v7: true, test: testing,
        win: aliveFoes === 0, report: text || '',
        enemies: (battleV7.enemies || []).map(e => ({ name: e.name, level: e.level })),
    });
    battleV7 = null;
    saveV7();
    return { ok: true, report: text, queued, outcome, test: testing };
}
export function abortBattleV7() {
    const name = battleV7 ? battleV7.name : '';
    battleV7 = null;
    saveV7();
    setBoard({ kind: 'pending', at: Date.now(), name, resumed: true, v7: true });
    return { ok: true };
}
export function getV7Diag() {
    return {
        active: !!battleV7,
        over: !!(battleV7 && battleV7.over),
        round: battleV7 ? battleV7.round : 0,
        activeId: battleV7 ? battleV7.activeId : '',
        allies: battleV7 ? battleV7.allies.length : 0,
        enemies: battleV7 ? battleV7.enemies.length : 0,
        lastError,
    };
}
export { v7Hero as heroV7 };


/* ---------------------------------------------------------------- 配牌（v2.1） */

/** 主角可用的卡（卡池用）。没开战也能取，准备屏要它。 */
export function heroCards() {
    const me = heroIn(battle);
    // 卡面文案必须取「当前」的快照：
    // 战斗存档里存的是开战那一刻的技能副本，旧档 / 重进会话后它们没有描述，
    // 卡池就会退回「常规攻击 / 自身增益」——玩家会以为描述丢了。
    // 只补展示字段（desc / effects / type / tags），数值仍用战斗副本，避免中途改数。
    const live = {};
    try {
        const snap = snapFn ? snapFn() : null;
        ((snap && snap.skills) || []).forEach(s => { if (s && s.name) live[s.name] = s; });
        ((snap && snap.items) || []).forEach(s => { if (s && s.name) live[s.name] = s; });
    } catch (_) { /* noop */ }

    const f = me || heroFighter();
    if (!f) return [];
    return Combat.cardsOf(f).map(c => {
        const s = live[c.name];
        const card = Object.assign({}, c);
        if (!s) return card;
        if (!card.desc) card.desc = s.desc || '';
        if (!card.effectText) card.effectText = s.effectText || '';
        if (!card.type) card.type = s.type || '';
        if (!card.effects || !card.effects.length) card.effects = s.effects || [];
        if (!card.tags || !card.tags.length) card.tags = s.tags || [];
        return card;
    });
}

/** 某个单位当前可用的卡（队友/敌人自动配牌展示用）。 */
export function cardsOfUnit(id) {
    const f = battle ? Combat.findFighter(battle, id) : null;
    return f ? Combat.cardsOf(f).map(c => Object.assign({}, c)) : [];
}

/** 预检：只算，不改状态。UI 拿它灰化槽位。 */
export function previewDeck(deck) {
    if (!battle) return { ok: false, reason: 'no-battle', slots: [] };
    return Combat.validateDeck(battle, deck, heroIn(battle));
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
    const f = id ? Combat.findFighter(battle, id) : heroIn(battle);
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
export function isBattling() { return (!!battle && !battle.over) || isBattlingV7(); }
export function getCombatDiag() { return { installed, active: !!battle, round: battle ? battle.round : 0, lastError }; }

export default {
    installCombatLink, heroFighter, suggestEnemy, startBattle, act, finishBattle,
    abortBattle, getBattleState, isBattling, getCombatDiag, battleReport,
    // v2.1 配牌
    normalizeBattle, heroCards, cardsOfUnit, previewDeck, planBattle, setTactic, autoDeck,
    stepBattle, runRoundBattle,
    // v2.17 单位来源
    heroIn, partyFighters, suggestAlly,
    // v7 真实战斗页
    startBattleV7, startPendingBattleV7, startTestBattleV7, getBattleStateV7, isBattlingV7,
    heroV7, cardsV7, playCardV7, skipV7, autoV7, setV7Focus, setV7Tactic,
    finishBattleV7, abortBattleV7, getV7Diag, stepAIV7,
};
