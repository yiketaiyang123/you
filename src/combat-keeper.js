/**
 * src/combat-keeper.js — 战斗结算内核（v2.0）
 * ============================================================================
 * 纯函数，不碰宿主、不碰 DOM、不调 AI。输入一份战斗状态，输出事件与战报。
 *
 * 公式全部照抄《命定之诗与黄昏之歌 v4.3》（见 docs/DESIGN_COMBAT_DATA_v2.md）：
 *
 *   先攻   ((agi + mod) * (1 + pct)) + d20 + initMod
 *   命中   d20 + 命中 − 闪避
 *   评级   ≥30 → 2.0(伤害翻倍) · ≥25 → 1.6 · ≥20 → 1.3 · 11–19 → 1.0
 *          8–10 → 0.8 · 4–7 → 0.3 · ≤3 → 失手
 *   伤害   (属性 + 属性修正) × 10 × 层级系数 + 威力 + 武器攻击
 *   减免   伤害 × def/(def+2000)
 *   抗性   物理 (con+str+agi)×0.0025 · 能量 (spi+int)×0.004 · 精神 spi×0.008 · 真实 0
 *
 * 插件只加一样东西：回合冷却（CD）。卡写「X 次/战斗」，这里补「N 回合后可再用」。
 *
 * 为什么必须本地算：正文 AI 算不了 176 + 163 再乘 1.6 再过一个 def/(def+2000)，
 * 它会在第三回合把血量算飞。这边算完只给它一份战报，它负责写「刀从哪个角度来」。
 */

/* ============================ 一、常量 ============================ */

import { LEXICON_BY_ID, valueAt as lexValue } from './lexicon_data.js';
import { onGuard, onInterrupt } from './lexicon_engine.js';

/** 层级系数（七层是神国区间，普通物品不触及）。 */
const TIER_COEF = [2.0, 2.8, 4.0, 8.0, 15.0, 35.0, 80.0];

/** 评级表：命中检定总值 → 伤害倍率。低于 4 视为失手。 */
const GRADE_TABLE = [
    { min: 30, rate: 2.0, word: '暴击' },
    { min: 25, rate: 1.6, word: '重击' },
    { min: 20, rate: 1.3, word: '命中' },
    { min: 11, rate: 1.0, word: '命中' },
    { min: 8, rate: 0.8, word: '擦伤' },
    { min: 4, rate: 0.3, word: '擦伤' },
];

/** 抗性系数：每点属性的减伤率。 */
const RESIST_COEF = {
    物理: (f) => (f.attrs.con + f.attrs.str + f.attrs.agi) * 0.0025,
    能量: (f) => (f.attrs.spi + f.attrs.int) * 0.004,
    精神: (f) => f.attrs.spi * 0.008,
    真实: () => 0,
};

/** 防御常数（卡的减伤公式分母）。包没给时用它。 */
const DEF_K = 2000;

/**
 * 世界刻度：一张卡的「怎么算」。
 *
 * 三个值都来自世界规则包（core/world_pack.js 校验过的那份）：
 *   rating        评级表 [{min, mult, label}]（包里的形状；引擎内部统一成 {min, rate, word}）
 *   tierCoef      层级系数
 *   defenseK      减伤分母
 *   attrMultiplier 属性乘数（卡写 ×10）
 *
 * 为什么做成「挂在战斗者身上」而不是全局变量：
 *   strike() 是纯函数，只有 attacker/defender 两个入参；把刻度放在战斗者上，
 *   就不必为它改 round/step/runRound 一路的函数签名。战斗状态存档时也只会多
 *   一小段 `_scale`，读旧档没有它时自动回落内置表。
 */
function normalizeScale(scale) {
    if (!scale || typeof scale !== 'object') return null;
    const out = {};
    if (Array.isArray(scale.rating) && scale.rating.length) {
        const r = scale.rating
            .filter(x => x && Number.isFinite(Number(x.min)))
            .map(x => ({
                min: Number(x.min),
                rate: Number(x.mult != null ? x.mult : x.rate) || 0,
                word: String(x.label || x.word || '命中'),
            }))
            .sort((a, b) => b.min - a.min);
        if (r.length) out.rating = r;
    }
    if (Array.isArray(scale.tierCoef) && scale.tierCoef.length) {
        const t = scale.tierCoef.map(Number).filter(n => Number.isFinite(n) && n > 0);
        if (t.length) out.tierCoef = t;
    }
    if (Number.isFinite(Number(scale.defenseK))) out.defenseK = Number(scale.defenseK);
    if (Number.isFinite(Number(scale.attrMultiplier)) && Number(scale.attrMultiplier) > 0) {
        out.attrMultiplier = Number(scale.attrMultiplier);
    }
    return Object.keys(out).length ? out : null;
}

/** 从战斗者身上取刻度（没有就用 null，调用方回落内置表）。 */
function scaleOf(f) {
    return (f && f._scale) || null;
}

/* ============================ 二、随机 ============================ */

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
        r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
}

function rngFrom(seed) {
    const r = mulberry32(hash32(seed));
    return {
        next: r,
        d20: () => 1 + Math.floor(r() * 20),
        int: (n) => Math.floor(r() * n),
    };
}

/* ============================ 三、战斗者 ============================ */

const ATTRS = ['str', 'agi', 'con', 'int', 'spi'];

function tierIndexOf(tier) {
    if (typeof tier === 'number' && tier >= 1) return Math.min(7, Math.floor(tier)) - 1;
    const t = String(tier || '');
    const map = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 六: 5, 七: 6 };
    const m = t.match(/[一二三四五六七]/);
    return m ? map[m[0]] : 0;
}

function normAttrs(a) {
    const out = {};
    ATTRS.forEach(k => { out[k] = Number((a && a[k]) || 0); });
    // 兼容中文键
    const cn = { 力量: 'str', 敏捷: 'agi', 体质: 'con', 智力: 'int', 精神: 'spi' };
    Object.keys(cn).forEach(name => {
        if (a && a[name] != null) out[cn[name]] = Number(a[name]) || 0;
    });
    return out;
}

function pool(v, fallback) {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    return Math.floor(fallback);
}

/**
 * 造一个战斗者。
 * @param {object} spec
 *   name, side('ally'|'enemy'), level, tier('三'|3), attrs({str..}), 
 *   atk 武器攻击, def 防御, hit 命中, eva 闪避,
 *   power 技能威力（普攻为 0）,
 *   hp/mp/sp {cur,max}, skills[]
 */
function createFighter(spec) {
    const s = spec || {};
    const scale = normalizeScale(s.scale);
    const ti = tierIndexOf(s.tier != null ? s.tier : Math.ceil((Number(s.level) || 1) / 4));
    // 层级系数优先用世界的刻度：修仙卡是 [2.0,3.5,6.13,10.72,18.76]，
    // 跟西幻的 [2.0,2.8,4,8,15,35,80] 完全不是一回事。
    const table = (scale && scale.tierCoef) ? scale.tierCoef : TIER_COEF;
    const coef = table[Math.min(table.length - 1, ti)];
    const attrs = normAttrs(s.attrs);
    const hpMax = pool(s.hp && s.hp.max, 100 * coef);
    const mpMax = pool(s.mp && s.mp.max, 0);
    const spMax = pool(s.sp && s.sp.max, 0);

    const f = {
        id: s.id || s.name,
        name: s.name || '无名者',
        side: s.side === 'enemy' ? 'enemy' : 'ally',
        level: Number(s.level) || 1,
        tier: ti + 1,
        coef,
        attrs,
        atk: Number(s.atk) || 0,
        def: Number(s.def) || 0,
        hit: Number(s.hit) || 0,
        eva: Number(s.eva) || 0,
        hp: { cur: pool(s.hp && s.hp.cur, hpMax), max: hpMax },
        mp: { cur: pool(s.mp && s.mp.cur, mpMax), max: mpMax },
        sp: { cur: pool(s.sp && s.sp.cur, spMax), max: spMax },
        skills: Array.isArray(s.skills) ? s.skills.slice() : [],
        // 背包里的消耗品（只带能结算治疗/回蓝的那些）
        items: Array.isArray(s.items) ? s.items.map(x => ({ ...x })) : [],
        mods: Array.isArray(s.mods) ? s.mods.map(m => ({ ...m })) : [],   // 装备/常驻战斗属性
        // 新词条（v1.10 · 61 条）：[{ id, lv, used }]。旧 mods 通道仍在，但词条只认这一份。
        lex: Array.isArray(s.lex) ? s.lex.map(x => ({ id: String(x.id || x), lv: Math.min(6, Math.max(1, Number(x.lv) || 1)), used: Number(x.used) || 0 })) : [],
        shield: Math.max(0, Number(s.shield) || 0),                      // 护盾池（先扣它再扣血）
        status: Array.isArray(s.status) ? s.status.map(x => ({ ...x })) : [],
        cd: {},
        uses: {},
        alive: true,
        guard: 0,
        guardBeat: -1,   // 防御挡到「自己下一次行动前」，这里记当时那一击
        _cards: null,    // 技能 → 卡 的解析缓存（每场一片，不跨档）
        _scale: scale,   // 世界刻度（评级表 / 层级系数 / 减伤分母 / 属性乘数）
    };
    // 来源标记（v2.17）：卡内队友 / AI 现场生成。
    // 只做标识、不参与计算，但必须透传 —— 否则收战与配牌分不清「这个人是谁给的」，
    // 同名去重与写回范围都会失去依据。
    if (s.fromCard === true) f.fromCard = true;
    if (s.fromAI === true) f.fromAI = true;
    if (f.hp.cur <= 0) { f.hp.cur = 0; f.alive = false; }
    return f;
}

/** 战斗者的主属性（物理用力量，法术用精神/智力）。 */
function mainAttr(f, action) {
    const key = (action && action.attr) || (action && action.damageType === '能量' ? 'int'
        : action && action.damageType === '精神' ? 'spi' : 'str');
    return Number(f.attrs[key] || 0);
}

/** 抗性减伤量。 */
function resistOf(f, type, dmg) {
    const fn = RESIST_COEF[type] || RESIST_COEF.物理;
    const r = Math.max(0, Math.min(0.85, fn(f)));
    return dmg * r;
}

/* ============================ 三点五、mods（战斗属性） ============================ */
/*
 * 为什么需要这一层：
 *   物品与技能的战斗属性不是「一个攻一个防」那么简单。卡里写的是
 *   「命中检定 +1」「先攻 −2」「敌方命中 −1」这类**修正**，落点是 check.* 键。
 *   以前这些记录生成出来只用于 UI 展示，战斗里完全不读 —— 玩家看到「命中 +2」
 *   但掷骰时没有加，等于装饰。
 *
 * 叠加规则（照抄卡里的判定，见 docs/DESIGN_COMBAT_DATA_v2.md §3.4）：
 *   命中 / 闪避 / 先攻 / 豁免：多来源**取最高**，不叠加
 *   五维检定、固伤、百分比、资源：**相加**
 * 负向词条（如「敌方命中 −1」）由施加方写在 scope:'enemy' 上，
 * 生效时在**受击方**的 eva/hit 里减去，而不是去改攻方的值。
 */
const MOD_MAX_KEYS = { 'check.hit': 1, 'check.eva': 1, 'check.init': 1, 'check.save': 1 };

function num0(v) { return Number.isFinite(Number(v)) ? Number(v) : 0; }

/** 把 [{k,v,scope}] 聚合成一组可用的修正。scope='enemy' 的项单独归到 foe*。 */
function aggMods(list) {
    const out = {
        hit: 0, eva: 0, init: 0, resist: 0, flee: 0, save: 0,
        dmgOut: 0, dmgIn: 0, cost: 0, flatAdd: 0, flatReduce: 0,
        foeHit: 0, foeEva: 0, criteria: 0,
    };
    const maxHit = [], maxEva = [], maxInit = [], maxSave = [];
    (list || []).forEach(m => {
        if (!m) return;
        const k = String(m.k || '');
        const v = num0(m.v);
        const toEnemy = m.scope === 'enemy' || m.scope === 'foe';
        if (k === 'check.hit') (toEnemy ? (out.foeHit += v) : maxHit.push(v));
        else if (k === 'check.eva') (toEnemy ? (out.foeEva += v) : maxEva.push(v));
        else if (k === 'check.init') maxInit.push(v);
        else if (k === 'check.save') maxSave.push(v);
        else if (k === 'check.resist') out.resist += v;
        else if (k === 'check.flee') out.flee += v;
        else if (k === 'check.crit') out.criteria += v;
        else if (k === 'flat.add') out.flatAdd += v;
        else if (k === 'flat.reduce') out.flatReduce += v;
        else if (k === 'pct.dmgOut') out.dmgOut += v;
        else if (k === 'pct.dmgIn') out.dmgIn += v;
        else if (k === 'pct.cost') out.cost += v;
        // check.str/agi/... 与 res.* 不进战斗结算：五维只读卡里的值，
        // 资源上限由 item-keeper.derive 汇总，这里不重复处理。
    });
    const maxOf = a => (a.length ? Math.max.apply(null, a) : 0);
    out.hit = maxOf(maxHit);
    out.eva = maxOf(maxEva);
    out.init = maxOf(maxInit);
    out.save = maxOf(maxSave);
    return out;
}

/* ---------------- 新词条工具（v1.10 · 61 条） ---------------- */

/** 取单位身上的词条（带解析后的定义）。 */
function lexEntries(f) {
    if (!f || !Array.isArray(f.lex)) return [];
    return f.lex.map(item => ({ item, entry: LEXICON_BY_ID.get(item.id) })).filter(x => x && x.entry);
}

/** 某个结算点上所有词条的数值之和。 */
function lexSum(f, hook) {
    return lexEntries(f).filter(x => x.entry.hook === hook)
        .reduce((a, x) => a + (Number(lexValue(x.entry, x.item.lv)) || 0), 0);
}

/** 某个结算点上的词条（含等级）。 */
function lexAt(f, hook) {
    return lexEntries(f).filter(x => x.entry.hook === hook);
}

/** 五维检定加成（对抗检定时用）。 */
function lexAttrOf(f, attr) {
    let v = 0;
    lexEntries(f).forEach(({ item, entry }) => {
        if (entry.hook === 'check_up' || entry.hook === 'check_down') {
            if (entry.attr === attr) v += (entry.sign === 'neg' ? -1 : 1) * (Number(lexValue(entry, item.lv)) || 0);
        }
    });
    return v;
}

/** 词条 → mods 条目（复用 aggMods 的「取最高 / 相加」规则，不另造一套）。 */
function lexAsMods(f) {
    const out = [];
    lexEntries(f).forEach(({ item, entry }) => {
        const v = Number(lexValue(entry, item.lv)) || 0;
        switch (entry.hook) {
            case 'hit_up': out.push({ k: 'check.hit', v }); break;
            case 'hit_down': out.push({ k: 'check.hit', v: -v, scope: 'enemy' }); break;
            case 'eva_up': out.push({ k: 'check.eva', v }); break;
            case 'eva_down': out.push({ k: 'check.eva', v: -v, scope: 'enemy' }); break;
            case 'init_up': out.push({ k: 'check.init', v }); break;
            case 'resist_up': out.push({ k: 'check.resist', v }); break;
            case 'fortify': out.push({ k: 'pct.dmgIn', v }); break;
            default: break;
        }
    });
    return out;
}

/** 战斗者的常驻修正（装备）+ 当前状态带来的修正。每次重算，数组很小。 */
function modsFor(f) {
    const list = (f && f.mods ? f.mods.slice() : []);
    ((f && f.status) || []).forEach(s => {
        if (s && Array.isArray(s.mods)) list.push.apply(list, s.mods);
    });
    list.push.apply(list, lexAsMods(f));
    return aggMods(list);
}

/** 临时卡牌的修正（技能自带）叠加在常驻之上。 */
function modsWith(f, extra) {
    const base = (f && f.mods ? f.mods.slice() : []);
    ((f && f.status) || []).forEach(s => { if (s && Array.isArray(s.mods)) base.push.apply(base, s.mods); });
    if (Array.isArray(extra)) base.push.apply(base, extra);
    return aggMods(base);
}

/* ============================ 三、六、护盾与状态 ============================ */
/*
 * 旧 EFFECT_IDS(13) / MOD_KEYS(12) 已按用户要求删除 —— 那套 id
 * （shield/regen/bleed/burn/poison/frostbite/stun/imprison/slow/hit_down/blind/crit_amp/lifesteal）
 * 是废案，与 docs/战斗词条表.md v1.10 的 61 条对不上。现在词条只有一条路：
 * createFighter(spec).lex → modsFor / strike / preDefend / applyOnHit。
 */

/** 护盾吸收：先扣盾，再扣血。返回被吸收的量。ignorePct = 忽盾穿透百分比。 */
function absorbShield(target, dmg, ignorePct) {
    if (!target || !(target.shield > 0) || !(dmg > 0)) return 0;
    const ign = Math.min(100, Math.max(0, Number(ignorePct) || 0));
    const usable = target.shield * (1 - ign / 100);
    const take = Math.min(Math.max(0, usable), dmg);
    target.shield = Math.round(Math.max(0, target.shield - take));
    return take;
}

/** 施加一个状态（同名状态刷新持续，不叠层 —— 卡里「多项同源不叠加」的口径）。 */
function addStatus(f, s) {
    if (!f || !s || !s.id) return;
    const turns = Math.max(1, num0(s.t));
    f.status = f.status.filter(x => x && x.id !== s.id);
    f.status.push({ ...s, turns, t: turns });
}

/** 回合开始结算：持续伤害 / 回复 / 是否被跳过。返回 true = 本击不能行动。 */
function turnStartFor(st, f) {
    if (!f || !f.alive) return false;
    const lines = [];
    // 1) 先按「当前」状态结算（这一下是状态生效的最后一次）
    f.status.slice().forEach(s => {
        if (s.dot > 0) {
            const dmg = Math.max(1, Math.round(s.dot));
            const real = applyHp(f, -dmg);
            if (real < 0) lines.push(`${f.name} 受【${s.id}】${Math.abs(real)}`);
        }
        if (s.regen > 0) {
            const heal = Math.max(1, Math.round(s.regen));
            const real = applyHp(f, heal);
            if (real > 0) lines.push(`${f.name} 因【${s.id}】回复 ${real}`);
        }
    });
    // 2) 眩晕类：本击直接失去行动
    const stunned = f.status.some(s => s.skip);
    // 3) 递减并清理
    f.status = f.status.map(s => ({ ...s, turns: s.turns - 1 })).filter(s => s.turns > 0);
    // 护盾状态到期 → 池子清零，避免「过期护盾还在挡伤害」
    if (!f.status.some(s => s.id === 'shield')) f.shield = 0;
    if (lines.length) lines.forEach(l => pushLine(st, beatNo(st) + l));
    if (stunned) pushLine(st, `${beatNo(st)}${f.name}［控制中，本击无法行动］`);
    return stunned;
}

/**
 * 命中后的效果结算。
 * 只做「引擎真的算得出来」的几种；其余留在卡里当叙事，不假装生效。
 */
function applyOnHit(st, actor, target, card, res) {
    const lexList = (card && Array.isArray(card.lex)) ? card.lex : [];
    if (!lexList.length || !target) return;

    // 词条命中后结算：目前只有持续伤害（蚀海）在这一层。
    // 其余结算点分别在 strike（伤害/减伤/反震）与 preDefend（挡下/打断）里。
    lexList.forEach(x => {
        const e = LEXICON_BY_ID.get(String(x && (x.id || x)));
        if (!e || e.hook !== 'dot_pct') return;
        const lv = Math.min(6, Math.max(1, Number(x.lv) || 1));
        const pct = Number(lexValue(e, lv)) || 0;
        const turns = (e.turns || {})[lv] || 1;
        const dot = Math.max(1, Math.round((target.hp.max || 100) * pct / 100));
        addStatus(target, { id: 'lex-' + e.id, t: turns, dot });
        pushLine(st, `${beatNo(st)}${target.name}陷入【${e.name}】［每击 ${dot}，${turns} 回合］`);
    });
}

/**
 * 评级：命中检定总值 → {rate, word}。低于最低档判失手。
 *
 * 第二参数可以是归一化过的刻度（{min, rate, word}），也可以直接是包里的原始
 * 评级表（{min, mult, label}）—— 两种形状都认，且**不改动传入对象**（它可能
 * 就是战斗存档里的 _scale，被写脏了会带进存档）。
 * 表按 min 递减是前提；包的入口 normalizeScale 已保证排序。
 */
function rate(total, scale) {
    const table = (scale && Array.isArray(scale.rating) && scale.rating.length)
        ? scale.rating : GRADE_TABLE;
    for (let i = 0; i < table.length; i++) {
        const row = table[i];
        if (!row) continue;
        if (total >= Number(row.min)) {
            return {
                rate: Number(row.rate != null ? row.rate : row.mult) || 0,
                word: String(row.word || row.label || '命中'),
            };
        }
    }
    return { rate: 0, word: '失手' };
}

/**
 * 一次攻击的结算。
 * @returns {object} {hit, d20, total, rate, word, dmg, detail}
 */
function strike(attacker, defender, action, rng) {
    const act = action || {};
    const scale = scaleOf(attacker) || scaleOf(defender) || null;
    const d20 = rng.d20();
    // 修正：自身装备/状态 + 对方「敌方命中 −N」这一类负向词条（scope:'enemy'）
    const am = modsWith(attacker, act.mods);
    const dm = modsFor(defender);
    const total = d20 + attacker.hit + am.hit + dm.foeHit - (defender.eva + dm.eva + am.foeEva);
    const g = rate(total, scale);
    const out = {
        hit: g.rate > 0,
        d20, total,
        // 战报要写「+ 命中 X − 闪避 Y」，所以把两段修正分别留下。
        // 只留 total 的话，正文 AI 看到一个总数却没过程，玩家也无法核对。
        atkHit: attacker.hit + am.hit + dm.foeHit,
        defEva: defender.eva + dm.eva + am.foeEva,
        rate: g.rate,
        word: g.word,
        dmg: 0,
        parts: [],
        _roll: d20,          // 概率特效要用同一颗骰子，避免「命中判定一次、特效又掷一次」
    };
    if (!out.hit) return out;

    // 伤害 = (属性 + 属性修正) × 属性乘数 × 层级系数 + 威力 + 武器攻击
    const attr = mainAttr(attacker, act);
    const power = Number(act.power) || 0;
    const weapon = Number(act.weaponAtk != null ? act.weaponAtk : attacker.atk) || 0;
    const mult = (scale && scale.attrMultiplier) || 10;
    let base = (attr * mult * attacker.coef) + power + weapon;

    out.parts.push({ label: '基础', value: Math.round(base) });

    // 评级倍率（暴击类加成作用在评级系数上：+0.1 = 暴击更狠）
    base *= g.rate * (1 + Math.max(0, am.criteria));

    // 伤害增减（百分比）与固伤：先乘百分比，再加固伤，与卡里 §6.4 的顺序一致
    const beforeMods = base;
    if (am.dmgOut) base *= (1 + am.dmgOut / 100);
    if (dm.dmgIn) base *= (1 - Math.min(95, Math.max(0, dm.dmgIn)) / 100);
    if (am.flatAdd || dm.flatReduce) base += (am.flatAdd - dm.flatReduce);
    if (base !== beforeMods) out.parts.push({ label: '词条', value: Math.round(base - beforeMods) });

    // ---- 新词条（攻方）：额外固定伤害 / 真实伤害 / 破甲 / 忽盾 ----
    const lxList = Array.isArray(act.lex) ? act.lex : [];
    const lxVal = (hook) => lxList.reduce((a, x) => {
        const e = LEXICON_BY_ID.get(String(x && (x.id || x)));
        if (!e || e.hook !== hook) return a;
        return a + (Number(lexValue(e, Math.min(6, Math.max(1, Number(x.lv) || 1)))) || 0);
    }, 0);
    const flatLex = lxVal('flat_dmg');
    const trueLex = lxVal('true_dmg');
    const penPct = lxVal('armor_pen');
    const ignPct = lxVal('ignore_shield');

    // 防御减免：伤害 × def/(def+分母)。破甲按百分比削防御（只影响这一次）
    const k = (scale && Number.isFinite(scale.defenseK)) ? scale.defenseK : DEF_K;
    const effDef = Math.max(0, defender.def * (1 - Math.min(100, penPct) / 100));
    const mit = base * (effDef / (effDef + k));
    base -= mit;
    out.parts.push({ label: '减免', value: -Math.round(mit) });

    // 抗性（按伤害类型占比）
    const types = act.dmgType || { 物理: 1 };
    let resist = 0;
    Object.keys(types).forEach(t => {
        const share = Number(types[t]) || 0;
        resist += resistOf(defender, t, base * share);
    });
    base -= resist;
    if (resist) out.parts.push({ label: '抗性', value: -Math.round(resist) });

    // 格挡
    if (defender.guard > 0) {
        const blocked = base * 0.5;
        base -= blocked;
        out.parts.push({ label: '格挡', value: -Math.round(blocked) });
    }

    // 反震：受击方按本次伤害的百分比反弹给攻击方（由上层落实）
    const thornsPct = lexSum(defender, 'thorns');
    if (thornsPct > 0) out.thorns = Math.max(1, Math.round(Math.max(1, base) * thornsPct / 100));

    // 固定点数（额外固定伤害 / 真实伤害）：不吃减免与抗性，最后直接加
    if (flatLex) { base += flatLex; out.parts.push({ label: '固伤', value: flatLex }); }
    if (trueLex) { base += trueLex; out.parts.push({ label: '真伤', value: trueLex }); }

    out.ignoreShieldPct = ignPct;
    out.dmg = Math.max(1, Math.round(base));
    return out;
}

/** 扣血 / 加血，返回实际变动。 */
function applyHp(target, delta) {
    const before = target.hp.cur;
    target.hp.cur = Math.max(0, Math.min(target.hp.max, before + delta));
    if (target.hp.cur <= 0) target.alive = false;
    return target.hp.cur - before;
}

/* ============================ 五、回合 ============================ */

/**
 * 一场战斗。
 * @param {object} opts { allies:[spec], enemies:[spec], seed, name }
 */
function buildEncounter(opts) {
    const o = opts || {};
    const seed = String(o.seed || Date.now());
    // 世界刻度随遭遇一起下发，双方战斗者各存一份（存档里就是 _scale）
    const scale = normalizeScale(o.scale);
    const allies = (o.allies || []).map(s => createFighter({ scale, ...s, side: 'ally' }));
    const enemies = (o.enemies || []).map(s => createFighter({ scale, ...s, side: 'enemy' }));
    return {
        seed,
        name: o.name || '遭遇战',
        round: 0,
        beat: 0,                  // 全局击序号：战报的 [n] 用它
        beatInRound: 0,           // 本轮第几击 1..beatsPerRound
        beatsPerRound: BEATS_PER_ROUND,
        plans: {},                // 单位 id → 本轮配牌（玩家手配 / 引擎自动配）
        tactic: o.tactic || 'focus',   // 集火 focus / 分散 spread / 护佑 guard
        order: [],                // 本击先攻序（UI 行动轴）
        allies,
        enemies,
        log: [],          // [{round, actor, target, skill, word, value, note}]
        itemUses: [],     // 本场用掉的消耗品名字（收战时统一扣数量）
        events: [],       // 结构化事件：UI 逐条演出用（战报仍走 lines）
        lines: [],        // 战报行（原样给 AI）
        over: false,
        outcome: '',
        startedAt: Date.now(),
    };
}

function allFighters(st) { return st.allies.concat(st.enemies).filter(f => f.alive); }

/** 先攻序。 */
function initiativeOrder(st, rng) {
    return allFighters(st).map(f => {
        // 先攻修正：装备/状态里的 check.init（多来源取最高），负值就是「先攻 −2」
        const m = modsFor(f);
        return {
            f,
            init: (f.attrs.agi * (1 + 0)) + m.init + rng.d20(),
        };
    }).sort((a, b) => b.init - a.init).map(x => x.f);
}

/** 找目标：给了 targetId 就打它，否则按战术挑。 */
function pickTarget(st, actor, targetId) {
    const pool2 = actor.side === 'ally' ? st.enemies : st.allies;
    const live = pool2.filter(f => f.alive);
    if (targetId) {
        const t = live.find(f => f.id === targetId || f.name === targetId);
        if (t) return t;
    }
    if (!live.length) return null;

    const ratio = f => f.hp.cur / (f.hp.max || 1);
    if (actor.side === 'ally') {
        const tactic = st.tactic || 'focus';
        if (tactic === 'spread') return live.slice().sort((a, b) => ratio(a) - ratio(b))[0];
        if (tactic === 'guard') return live.slice().sort((a, b) => a.hp.cur - b.hp.cur)[0];
        return live.slice().sort((a, b) => (b.hp.max - a.hp.max) || (b.level - a.level))[0];   // 集火：先啃硬的
    }
    // 敌方优先打血最少的
    return live.slice().sort((a, b) => ratio(a) - ratio(b))[0];
}

function roundTag(st) { return '[' + Math.max(1, num(st.beat, st.round || 1)) + ']'; }

/*
 * 战报行式（用户 2026-12-11 定稿，原型 §5.2）：
 *   02 林言 对 卡恩·剑士 使用 裂颅重击 ［d20 14 + 命中 6 − 闪避 2 = 18，命中］
 *      卡恩·剑士 受到 −455 点伤害，剩余生命值 2145
 * 击号两位、同一击内所有单位同号；检定式用全角方括号。
 */
function beatNo(st) {
    var n = Math.max(1, num(st.beat, st.round || 1));
    return n < 10 ? '0' + n : String(n);
}

/** 攻击检定式：［d20 14 + 命中 6 − 闪避 2 = 18，命中］ */
function calcOf(res) {
    if (!res) return '［—］';
    return '［d20 ' + num(res.d20) + ' + 命中 ' + num(res.atkHit)
        + ' − 闪避 ' + num(res.defEva) + ' = ' + num(res.total)
        + '，' + String(res.word || '命中') + '］';
}

function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : (d || 0); }

/* ============================ 六、卡（技能）层 ============================ */
/*
 * 一张「卡」= 一个可入槽的动作。它把角色卡里的技能条目、以及普攻/防御/逃跑
 * 这三种无来源动作，统一成同一个形状，配牌、校验、出牌、UI 只看这一种结构。
 *
 * 为什么要有这一层：技能在卡里是一段人话（「造成 28% 伤害」），
 * 而配牌需要的是「占攻槽还是动槽、耗多少、冷却几击、能不能放」。
 * 这层只做翻译，不做判定——判定仍在 strike/applyHp。
 */

/** 每轮几击（v5 定稿：一轮 3 击，每击 1 攻 + 1 动）。 */
const BEATS_PER_ROUND = 3;

/** 卡面没写冷却时，按品质兜底（击）。 */
const QUALITY_CD = { 普通: 0, 精良: 0, 稀有: 1, 史诗: 2, 传说: 3, 神话: 4, 唯一: 4 };

/** 名字里带这些字且没有威力 → 动作牌（护盾、治疗、领域、位移…）。 */
const ACT_RE = /护|盾|疗|愈|恢复|回复|祝福|增益|领域|结界|法阵|阵|步|移动|闪避|隐身|驱散|净化|守护|据守|姿态|号令|旗/;

function basicCard() {
    return {
        name: '普通攻击', glyph: '击', kind: 'atk', power: 0,
        cost: { mp: 0, sp: 0 }, cd: 0, uses: 0, heal: 0,
        target: 'enemy', dmgType: { 物理: 1 }, hits: 1, aoe: false,
        basic: true, desc: '不耗资源，占攻槽',
    };
}

function defendCard() {
    return {
        name: '防御', glyph: '守', kind: 'defend', power: 0,
        cost: { mp: 0, sp: 0 }, cd: 0, uses: 0, heal: 0,
        target: 'self', basic: false, desc: '挡到自己下一次行动前，减伤五成',
    };
}

function fleeCard() {
    return {
        name: '逃跑', glyph: '走', kind: 'flee', power: 0,
        cost: { mp: 0, sp: 0 }, cd: 0, uses: 0, heal: 0,
        target: 'self', basic: false, desc: '敏捷对抗，成功即撤离',
    };
}

/**
 * 任意入参 → 卡。认三种：字符串（卡名）、技能条目（item-keeper 的 skill 记录）、卡对象。
 * @returns {object|null}
 */
function toCard(spec) {
    if (!spec) return null;
    const s = typeof spec === 'string' ? { name: spec } : spec;
    const name = String(s.name || s.n || '').trim();

    // 无名字但给了种类：防御/逃跑/普攻这三种引擎动作允许省略名字
    if (s.kind === 'defend' || s.defendOnly) return Object.assign(defendCard(), name ? { name } : {});
    if (s.kind === 'flee') return Object.assign(fleeCard(), name ? { name } : {});
    if (!name) return null;

    if (/^(basic|普攻|普通攻击)$/i.test(name) || s.basic === true) return basicCard();
    if (/^(防御|据守|格挡)$/.test(name)) return Object.assign(defendCard(), { name });
    if (/^(逃跑|撤离)$/.test(name)) return Object.assign(fleeCard(), { name });

    const base = s.base || {};
    const power = num(s.power != null ? s.power : base.power);
    const healRaw = num(s.heal);
    const costSrc = s.cost;
    const costMp = num(s.mp != null ? s.mp
        : (costSrc && typeof costSrc === 'object' ? costSrc.mp : (costSrc != null ? costSrc : base.cost)));
    const costSp = num(s.sp != null ? s.sp : (costSrc && typeof costSrc === 'object' ? costSrc.sp : 0));

    let kind;
    if (s.slotCost === 'action') kind = 'act';
    else if (s.slotCost === 'attack' || s.slotCost === 'both') kind = 'atk';
    else if (s.kind === 'heal' || s.kind === 'buff' || s.kind === 'act') kind = 'act';
    else if (ACT_RE.test(name) && !(power > 0)) kind = 'act';
    else kind = 'atk';

    // 治疗牌：卡里可能写 power，也可能写 heal；两种都收
    const heal = healRaw || (s.kind === 'heal' ? power : 0);
    const q = String(s.quality || '普通');
    const cd = s.cd != null ? num(s.cd) : (QUALITY_CD[q] != null ? QUALITY_CD[q] : 0);
    const uses = num(s.uses != null ? s.uses : s.usesPerBattle);

    const target = s.target === 'self' ? 'self'
        : heal > 0 ? 'ally'
            : kind === 'act' ? 'self'
                : 'enemy';

    return {
        name,
        glyph: String(s.glyph || name.slice(0, 1) || '击'),
        kind,
        power,
        heal,
        cost: { mp: Math.max(0, costMp), sp: Math.max(0, costSp) },
        cd: Math.max(0, cd),
        uses: Math.max(0, uses),
        target,
        dmgType: s.dmgType || { 物理: 1 },
        hits: Math.max(1, num(s.hits, 1)),
        aoe: !!s.aoe,
        twoSlots: s.slotCost === 'both',
        quality: q,
        desc: String(s.desc || s.text || ''),
        // 消耗品：背包里的一件，出牌即消耗（数量在收战时结算）
        mp: Math.max(0, num(s.mp)),
        item: !!s.item,
        effectText: String(s.effectText || ''),
        // 战斗属性与特效必须跟着卡走：以前这两项在这里被丢掉，
        // 于是「命中 +2」「攻击附带中毒」全部只在 UI 上显示、战斗里不存在。
        mods: Array.isArray(s.mods) ? s.mods.map(m => ({ ...m })) : [],
        effects: Array.isArray(s.effects) ? s.effects.map(e => ({ ...e })) : [],
    };
}

/** 战斗者身上没有技能时，给敌人一套通用战术（不编世界内容，只给机制名）。 */
function genericSpecs(f) {
    const c = f.coef || 1;
    return [
        { name: '突袭', kind: 'atk', power: Math.round(40 * c), cd: 0 },
        { name: '重击', kind: 'atk', power: Math.round(90 * c), cd: 2 },
        { name: '据守', kind: 'defend', cd: 0 },
    ];
}

/** 战斗者可用的卡（缓存在 fighter 上，同场不重复解析）。 */
function cardsOf(f) {
    if (f._cards && f._cards.length) return f._cards;
    const out = [];
    (f.skills || []).forEach(s => { const c = toCard(s); if (c && !out.some(x => x.name === c.name)) out.push(c); });
    // 消耗品：和技能同池，占动作槽。同名物品不与技能混（技能优先）
    (f.items || []).forEach(it => { const c = toCard(it); if (c && !out.some(x => x.name === c.name)) out.push(c); });
    if (!out.length && f.side === 'enemy') {
        genericSpecs(f).forEach(s => { const c = toCard(s); if (c) out.push(c); });
    }
    f._cards = out;
    return out;
}

/* ============================ 七、配牌与合法性 ============================ */

/** 按名字到该战斗者的技能表里取卡；取不到再退回通用解析。 */
function cardByName(f, name) {
    const key = String(name || '').trim();
    if (!key) return null;
    const pool = f ? cardsOf(f) : [];
    const hit = pool.find(c => c.name === key);
    return hit ? Object.assign({}, hit) : toCard(key);
}

/**
 * 配牌里的一个槽位 → 卡。
 * 关键：配牌只存名字，必须回到「这个单位自己的技能表」里取数值，
 * 不能凭名字凭空造一张（那样消耗/冷却全会丢）。
 */
function asCard(f, v) {
    if (v == null || v === '' || v === false) return null;
    if (typeof v === 'string') return cardByName(f, v);
    if (typeof v !== 'object') return null;
    if (v.cost && v.kind) {                    // 已经是完整的卡
        const c = Object.assign({}, v);
        c.targetId = v.targetId ? String(v.targetId) : '';
        return c;
    }
    const nm = v.name || v.n;
    // 只给名字 → 回技能表里取；带了种类/威力/消耗等实质字段 → 就地解析
    const detailed = v.kind || v.power != null || v.base || v.heal != null
        || v.cd != null || v.uses != null || v.slotCost || v.dmgType;
    let c = detailed ? toCard(v) : (nm ? cardByName(f, String(nm)) : null);
    if (!c && nm) c = cardByName(f, String(nm));
    if (!c) return null;
    c = Object.assign({}, c);
    if (v.targetId) c.targetId = String(v.targetId);
    return c;
}

/** 槽位入参 → 卡：null/''/false = 空槽；字符串 = 卡名；对象 = {name, targetId}。 */
function normalizeSlot(v, f) {
    return asCard(f, v);
}

/**
 * 宽松配牌 → 标准结构。三种写法都吃：
 *   [{attack:{name,targetId}, action:{kind:'defend'}}]   ← 本插件标准
 *   [['破甲斩','铁壁'], [null,'防御'], ...]              ← v5 原型的 [[atk,act]×3]
 *   单个值（只有攻槽）
 */
function normalizeDeck(deck, st, unit) {
    const n = num(st && st.beatsPerRound, BEATS_PER_ROUND) || BEATS_PER_ROUND;
    // 主力默认是主角：按 id 认，别依赖「第 0 位一定是玩家」——
    // v2.17 起队友会进 allies，顺序一旦被改动，配牌就会配到别人身上。
    const f = unit || (st && st.allies && (st.allies.find(a => a && a.id === 'hero') || st.allies[0])) || null;
    const src = Array.isArray(deck) ? deck : [];
    const out = [];
    for (let i = 0; i < n; i++) {
        const b = src[i];
        let atk = null, act = null;
        if (Array.isArray(b)) {
            atk = normalizeSlot(b[0], f);
            act = normalizeSlot(b[1], f);
        } else if (b && typeof b === 'object') {
            atk = normalizeSlot(b.attack, f);
            act = normalizeSlot(b.action, f);
        } else {
            atk = normalizeSlot(b, f);
        }
        // 双槽技能不在这里吞掉动槽：留给 validateDeck 报「槽冲突」，玩家才看得见
        out.push({ attack: atk, action: act });
    }
    return out;
}

/** 单张卡的合法性（不产生副作用）。pools/cd/uses 可传虚拟副本；beat 是「假定在第几击出」。 */
function checkCard(f, card, pools, cd, uses, beat) {
    if (!f) return { status: 'dead', note: '没有出战单位' };
    if (!f.alive) return { status: 'dead', note: '已倒下' };
    if (!card || card.basic || card.kind === 'defend' || card.kind === 'flee') return { status: 'ok', note: '' };
    if (card.uses && num(uses[card.name]) >= card.uses) return { status: 'uses', note: `每场 ${card.uses} 次已用完` };
    const ready = num(cd[card.name]);
    if (ready > num(beat)) return { status: 'cd', note: `还需 ${ready - num(beat)} 击` };
    if (card.cost.mp > num(pools.mp)) return { status: 'cost', note: `MP 差 ${card.cost.mp - num(pools.mp)}` };
    if (card.cost.sp > num(pools.sp)) return { status: 'cost', note: `SP 差 ${card.cost.sp - num(pools.sp)}` };
    return { status: 'ok', note: '' };
}

/** 在虚拟副本上扣资源/记冷却，供预检按顺序推算。cd 存的是「最早可用的击号」。 */
function spendVirtual(card, pools, cd, uses, beat) {
    if (!card || card.basic || card.kind === 'defend' || card.kind === 'flee') return;
    pools.mp = Math.max(0, num(pools.mp) - card.cost.mp);
    pools.sp = Math.max(0, num(pools.sp) - card.cost.sp);
    if (card.cd > 0) cd[card.name] = num(beat) + card.cd + 1;   // 「N 击不能用」→ 最早可用 = 本击 + N + 1
    uses[card.name] = num(uses[card.name]) + 1;
}

/**
 * 整副牌的合法性：按击序推算资源，标出每槽的状态。
 * UI 拿去灰化，引擎在出牌时再自行校验一次（不信任 UI 状态）。
 * @returns {{ok:boolean, slots:Array, beats:Array}}
 */
function validateDeck(st, deck, unit) {
    // 主力默认是主角：按 id 认，别依赖「第 0 位一定是玩家」——
    // v2.17 起队友会进 allies，顺序一旦被改动，配牌就会配到别人身上。
    const f = unit || (st && st.allies && (st.allies.find(a => a && a.id === 'hero') || st.allies[0])) || null;
    const beats = normalizeDeck(deck, st, f);
    const pools = { mp: f ? f.mp.cur : 0, sp: f ? f.sp.cur : 0 };
    const cd = Object.assign({}, (f && f.cd) || {});
    const uses = Object.assign({}, (f && f.uses) || {});
    const slots = [];
    const b0 = num(st && st.beat) + 1;      // 配的是「下一击起」的三击
    let ok = true;

    beats.forEach((b, i) => {
        const beatNo = b0 + i;
        ['attack', 'action'].forEach(slot => {
            const card = b[slot];
            if (!card) { slots.push({ beat: i + 1, slot, name: '', status: 'empty', note: '' }); return; }
            if (slot === 'action' && b.attack && b.attack.twoSlots) {
                ok = false;
                slots.push({ beat: i + 1, slot, name: card.name, status: 'slot', note: '攻槽是双槽技能，动槽已占满' });
                return;
            }
            const r = checkCard(f, card, pools, cd, uses, beatNo);
            if (r.status !== 'ok') ok = false; else spendVirtual(card, pools, cd, uses, beatNo);
            slots.push({ beat: i + 1, slot, name: card.name, status: r.status, note: r.note });
        });
    });
    return { ok, slots, beats };
}

/** 写入某个单位本轮配牌（默认主角）。 */
function plan(st, deck, unitId) {
    if (!st) return { ok: false, reason: 'no-battle' };
    const f = unitId ? findFighter(st, unitId) : st.allies[0];
    if (!f) return { ok: false, reason: 'no-unit' };
    const v = validateDeck(st, deck, f);
    if (!st.plans) st.plans = {};
    st.plans[f.id] = v.beats;
    return { ok: v.ok, plan: v.beats, slots: v.slots };
}

function findFighter(st, id) {
    return allFightersAll(st).find(f => f.id === id || f.name === id) || null;
}

function allFightersAll(st) {
    return (st.allies || []).concat(st.enemies || []);
}

/* ============================ 八、自动配牌 ============================ */
/*
 * 敌人与队友（非玩家单位）由引擎自己配牌。规则刻意做得「保守而可解释」：
 *   攻槽  能负担的最高威力；同档交替出，不至于整场只放一招
 *   动槽  血量低于四成先治疗；否则有领域/增益就在第 1 击放掉；再否则留空
 * 全程用虚拟资源池推算，保证计划出来的 6 张牌真的付得起。
 * 同一 seed + 同一单位 → 同一套牌（确定性，重抽不改战局）。
 */

function autoDeal(st, f) {
    const n = num(st.beatsPerRound, BEATS_PER_ROUND);
    const beats = [];
    if (!f) return beats;

    const cards = cardsOf(f);
    const atks = cards.filter(c => c.kind === 'atk').sort((a, b) => (b.power - a.power) || a.name.localeCompare(b.name));
    const acts = cards.filter(c => c.kind === 'act');
    const heals = acts.filter(c => c.heal > 0).sort((a, b) => b.heal - a.heal);
    const buffs = acts.filter(c => c.heal <= 0 && !/防御|据守/.test(c.name));
    const guards = cards.filter(c => c.kind === 'defend');

    const pools = { mp: f.mp.cur, sp: f.sp.cur };
    const cd = Object.assign({}, f.cd || {});
    const uses = Object.assign({}, f.uses || {});
    const used = new Set();
    const b0 = num(st.beat) + 1;

    for (let i = 0; i < n; i++) {
        const beatNo = b0 + i;
        // 攻槽：先挑没出过的里威力最高的；都出过了就允许重复（别让攻槽空着）
        let usableAtks = atks.filter(c => checkCard(f, c, pools, cd, uses, beatNo).status === 'ok' && !used.has('a:' + c.name));
        if (!usableAtks.length) usableAtks = atks.filter(c => checkCard(f, c, pools, cd, uses, beatNo).status === 'ok');
        let atk = null;
        if (usableAtks.length) {
            const top = usableAtks[0];
            const same = usableAtks.filter(c => c.power >= top.power * 0.85);
            atk = same[i % same.length] || top;
        }
        if (atk) { spendVirtual(atk, pools, cd, uses, beatNo); used.add('a:' + atk.name); }

        // 动槽：治疗 > 领域/增益（首击）> 防御（残血）> 留空
        let act = null;
        const hurt = f.hp.max > 0 && f.hp.cur / f.hp.max < 0.4;
        if (hurt && heals.length) {
            const h = heals.find(c => checkCard(f, c, pools, cd, uses, beatNo).status === 'ok');
            if (h) act = h;
        }
        if (!act && buffs.length) {
            const b = buffs.find(c => checkCard(f, c, pools, cd, uses, beatNo).status === 'ok' && !used.has('b:' + c.name));
            if (b) act = b;
        }
        if (!act && guards.length && hurt) {
            act = guards[0];
        }
        if (act) { spendVirtual(act, pools, cd, uses, beatNo); used.add('b:' + act.name); }

        beats.push({
            attack: atk ? { name: atk.name } : null,
            action: act ? { name: act.name } : null,
        });
    }
    return beats;
}

/** 本轮开局：没有配牌的单位（队友、敌人）就地自动配。 */
function ensurePlans(st) {
    if (!st.plans) st.plans = {};
    allFightersAll(st).forEach(f => {
        if (!f.alive || st.plans[f.id]) return;
        st.plans[f.id] = autoDeal(st, f);
    });
}

/* ============================ 九、推进一击 ============================ */

/** 出牌时的最终校验 + 真扣资源。 */
function checkAndSpend(f, card, st) {
    const beat = num(st && st.beat);
    const r = checkCard(f, card, { mp: f.mp.cur, sp: f.sp.cur }, f.cd || {}, f.uses || {}, beat);
    if (r.status !== 'ok') return r;
    if (card.basic || card.kind === 'defend' || card.kind === 'flee') return r;
    // 消耗减免（pct.cost）：卡里「消耗 −20%」这类词条在这里生效
    const cm = modsFor(f);
    const k = 1 - Math.min(90, Math.max(0, cm.cost)) / 100;
    f.mp.cur = Math.max(0, f.mp.cur - Math.round(card.cost.mp * k));
    f.sp.cur = Math.max(0, f.sp.cur - Math.round(card.cost.sp * k));
    if (card.cd > 0) f.cd[card.name] = beat + card.cd + 1;
    f.uses[card.name] = num(f.uses[card.name]) + 1;
    return r;
}

/** 这一击某单位要出的牌。 */
function cardsForBeat(st, actor, ord, legacy) {
    if (legacy) {
        const o = ord || {};
        if (o.kind === 'defend') return [defendCard()];
        if (o.kind === 'flee') return [fleeCard()];
        const c = o.skill ? asCard(actor, o.skill) : basicCard();
        if (!c) return [];
        if (o.targetId) c.targetId = o.targetId;
        return [c];
    }
    const list = [];
    const planOfUnit = st.plans && st.plans[actor.id];
    const beat = planOfUnit && planOfUnit[Math.max(0, num(st.beatInRound) - 1)];
    if (beat) {
        const atk = asCard(actor, beat.attack);
        if (atk) list.push(atk);
        if (beat.attack && beat.attack.twoSlots) return list;      // 双槽技能只出一次
        const act = asCard(actor, beat.action);
        if (act) list.push(act);
    }
    if (!list.length) list.push(basicCard());
    return list;
}

/** 治疗/增益的目标：自己、最惨的队友，或对面。 */
function pickPlayTarget(st, actor, card) {
    if (!card) return null;
    if (card.target === 'self') return actor;
    if (card.target === 'ally') {
        const pool2 = actor.side === 'ally' ? st.allies : st.enemies;
        const list = pool2.filter(f => f.alive);
        if (!list.length) return actor;
        return list.slice().sort((a, b) => (a.hp.cur / (a.hp.max || 1)) - (b.hp.cur / (b.hp.max || 1)))[0];
    }
    return pickTarget(st, actor, card.targetId);
}

/** 结构化事件：UI 按它逐条演出（谁→谁、什么牌、结果）。 */
function pushEvent(st, ev) {
    if (!st.events) st.events = [];
    st.events.push(Object.assign({ beat: st.beat, round: st.round }, ev));
}

/** 词条附带状态 → mods（拒潮/汲川的「坚固/闪避+/抵抗+」等）。 */
function lexBuffMods(name) {
    if (name === '闪避+') return [{ k: 'check.eva', v: 5 }];
    if (name === '抵抗+') return [{ k: 'check.resist', v: 5 }];
    if (name === '坚固') return [{ k: 'pct.dmgIn', v: 8 }];
    return [];
}

/**
 * 防守侧词条的前置判定（v1.10 §4）。
 * 断江/乱星/镇天是「敌动我断」，拒潮/汲川是「敌打我挡」——都在伤害之前决定结果。
 * @returns {null|{kind:'guard'|'interrupt', entry, r, punish?, miss?}}
 */
function preDefend(st, actor, target, card, rng) {
    if (!target || !target.alive || target === actor) return null;
    const isAtk = card && card.kind === 'atk';
    const isAct = card && card.kind === 'act';
    if (!isAtk && !isAct) return null;

    for (const { item, entry } of lexEntries(target)) {
        if (isAtk && (entry.hook === 'guard_shield' || entry.hook === 'guard_heal')) {
            if (entry.maxTrigger && (item.used || 0) >= entry.maxTrigger) continue;
            const r = onGuard(entry, item.lv, target, actor, rng, { used: item.used || 0 });
            if (r.blocked) {
                item.used = (item.used || 0) + 1;
                return { kind: 'guard', entry, r };
            }
            continue;
        }
        if (isAtk && (entry.hook === 'disrupt_attack' || entry.hook === 'suppress_both')) {
            const r = onInterrupt(entry, item.lv, target, actor, rng);
            if (r.stop) return { kind: 'interrupt', entry, r, miss: true, punish: r.dmg };
            continue;
        }
        if (isAct && (entry.hook === 'interrupt_action' || entry.hook === 'suppress_both')) {
            const r = onInterrupt(entry, item.lv, target, actor, rng);
            if (r.stop) return { kind: 'interrupt', entry, r, miss: false, punish: r.dmg };
            continue;
        }
    }
    return null;
}

/** 作用于施法者自身的词条（护盾 / 回复）：动作牌不经过 strike，必须单独结算。 */
function applySelfLex(st, actor, card) {
    const list = (card && Array.isArray(card.lex)) ? card.lex : [];
    list.forEach(x => {
        const e = LEXICON_BY_ID.get(String(x && (x.id || x)));
        if (!e) return;
        if (e.hook !== 'shield' && e.hook !== 'heal') return;
        const lv = Math.min(6, Math.max(1, Number(x.lv) || 1));
        const pct = Number(lexValue(e, lv)) || 0;
        const n = Math.max(1, Math.round((actor.hp.max || 100) * pct / 100));
        if (e.hook === 'shield') {
            actor.shield = Math.round((actor.shield || 0) + n);
            addStatus(actor, { id: 'lex-' + e.id, t: 2 });
            pushLine(st, `${beatNo(st)}${actor.name}获得【${e.name}】护盾 ${n}（2 回合）`);
        } else {
            const real = applyHp(actor, n);
            if (real > 0) pushLine(st, `${beatNo(st)}${actor.name}因【${e.name}】回复 ${real}`);
        }
    });
}

/** 打出一张牌。所有数值仍由 strike/applyHp 决定。 */
function resolveCard(st, actor, card, rng) {
    if (!card) return;

    if (card.kind === 'defend') {
        actor.guard = 1;
        actor.guardBeat = st.beat;
        pushLine(st, `${beatNo(st)}${actor.name}据守［减伤五成］`);
        pushEvent(st, { kind: 'defend', actorId: actor.id, actor: actor.name, targetId: actor.id, target: actor.name, skill: card.name, word: '据守', value: 0 });
        return;
    }

    const target = pickPlayTarget(st, actor, card);

    if (card.kind === 'flee') {
        const ok = rng.d20() + actor.attrs.agi > 12 + (target ? target.attrs.agi : 0);
        pushLine(st, `${beatNo(st)}${actor.name}试图脱离战场［敏捷对抗 ${ok ? '成功' : '失败'}］`);
        pushEvent(st, {
            kind: 'flee', actorId: actor.id, actor: actor.name,
            targetId: target ? target.id : '', target: target ? target.name : '',
            skill: card.name, word: ok ? '脱离成功' : '脱离失败', value: 0,
        });
        if (ok && actor.side === 'ally') finish(st, '撤离');
        return;
    }

    if (!target) {
        pushLine(st, `${beatNo(st)}${actor.name}使用${card.name}［无目标］`);
        pushEvent(st, { kind: 'miss', actorId: actor.id, actor: actor.name, skill: card.name, word: '无目标', value: 0 });
        return;
    }

    const chk = checkAndSpend(actor, card, st);
    if (chk.status !== 'ok') {
        pushLine(st, `${beatNo(st)}${actor.name}使用${card.name}［未能出手：${chk.note}］`);
        st.log.push({ round: st.round, beat: st.beat, actor: actor.name, target: target.name, skill: card.name, word: '未能出手', value: 0, note: chk.note });
        pushEvent(st, {
            kind: 'blocked', actorId: actor.id, actor: actor.name,
            targetId: target.id, target: target.name, skill: card.name, word: '未能出手', value: 0, note: chk.note,
        });
        return;
    }

    // 防守侧词条：拒潮 / 汲川挡下攻击，断江 / 乱星 / 镇天打断或落空（v1.10 §4）
    const pd = preDefend(st, actor, target, card, rng);
    if (pd) {
        if (pd.kind === 'guard') {
            const g = pd.r;
            if (g.shield > 0) target.shield = Math.round((target.shield || 0) + g.shield);
            if (g.heal > 0) applyHp(target, g.heal);
            if (g.buff) {
                addStatus(target, { id: 'lex-' + g.buff, t: g.buffTurns || 2, mods: lexBuffMods(g.buff) });
            }
            const bits = [];
            if (g.shield > 0) bits.push('护盾 +' + g.shield);
            if (g.heal > 0) bits.push('回复 +' + g.heal);
            if (g.buff) bits.push('获得 ' + g.buff);
            pushLine(st, `${beatNo(st)}${target.name}以【${pd.entry.name}】挡下${actor.name}的${card.name}［对抗 ${g.roll.mine}:${g.roll.theirs} 成功］${bits.join('，')}`);
            st.log.push({ round: st.round, beat: st.beat, actor: target.name, target: actor.name, skill: pd.entry.name, word: '挡下', value: 0 });
            pushEvent(st, {
                kind: 'guard', actorId: target.id, actor: target.name, targetId: actor.id, target: actor.name,
                skill: pd.entry.name, word: '挡下', value: 0, shield: g.shield || 0, heal: g.heal || 0,
            });
            return;
        }
        // 打断：这一张牌不生效，攻击者吃罚伤
        if (pd.punish > 0) applyHp(actor, -pd.punish);
        const w = pd.miss ? '攻击落空' : '动作被打断';
        pushLine(st, `${beatNo(st)}${target.name}以【${pd.entry.name}】${w}${actor.name}的${card.name}［对抗 ${pd.r.mine}:${pd.r.theirs}］${pd.punish ? '，罚伤 ' + pd.punish : ''}`);
        st.log.push({ round: st.round, beat: st.beat, actor: target.name, target: actor.name, skill: pd.entry.name, word: w, value: -pd.punish });
        pushEvent(st, {
            kind: 'interrupt', actorId: target.id, actor: target.name, targetId: actor.id, target: actor.name,
            skill: pd.entry.name, word: w, value: -pd.punish,
        });
        return;
    }

    // 自身增益 / 领域这类牌：没有威力也没有治疗，只是「摆一个姿态」。
    // 必须在这里截住——它们的 target 是 self，继续往下走会拿 strike 打自己
    // 一记（伤害公式里属性部分照样生效），等于每放一次 buff 就自残一次。
    if (!card.basic && card.kind === 'act' && !(card.power > 0) && !(card.heal > 0)
        && !(card.item && card.mp > 0)) {
        applySelfLex(st, actor, card);
        pushLine(st, `${beatNo(st)}${actor.name}使用${card.name}［生效］`);
        st.log.push({ round: st.round, beat: st.beat, actor: actor.name, target: actor.name, skill: card.name, word: '生效', value: 0 });
        pushEvent(st, {
            kind: 'buff', actorId: actor.id, actor: actor.name,
            targetId: actor.id, target: actor.name, skill: card.name, word: '生效', value: 0,
            glyph: card.glyph,
        });
        return;
    }

    // 治疗 / 回复资源（消耗品也走这里）
    if (card.heal > 0 || (card.item && card.mp > 0)) {
        // 技能的治疗吃属性与层级；消耗品是卡面写死的绝对量，不再放大
        const heal = card.item
            ? Math.round(card.heal)
            : Math.round(card.heal * actor.coef + actor.attrs.spi * 10);
        const real = heal > 0 ? applyHp(target, heal) : 0;
        let mpReal = 0;
        if (card.item && card.mp > 0 && target.mp) {
            const before = target.mp.cur;
            target.mp.cur = Math.min(target.mp.max, before + Math.round(card.mp));
            mpReal = target.mp.cur - before;
        }
        const bits = [];
        if (real > 0) bits.push('治疗 +' + real);
        if (mpReal > 0) bits.push('MP +' + mpReal);
        // 治疗行式（原型 §5.2）：
        //   02 塞西 对 布兰 使用 圣光抚慰 ［治疗量 120］ 布兰 恢复 +120 点生命，剩余生命值 2040
        const healLine = real > 0
            ? `${beatNo(st)}${actor.name}对${target.name}使用${card.name}［治疗量 ${real}］${target.name}恢复+${real}点生命，剩余生命值${num(target.hp && target.hp.cur)}`
            : `${beatNo(st)}${actor.name}对${target.name}使用${card.name}［${bits.join(' · ') || '已使用'}］`;
        pushLine(st, healLine + (mpReal > 0 && real > 0 ? `，MP +${mpReal}` : ''));
        st.log.push({
            round: st.round, beat: st.beat, actor: actor.name, target: target.name,
            skill: card.name, word: real > 0 ? '治疗' : '回复', value: real,
        });
        pushEvent(st, {
            kind: 'heal', actorId: actor.id, actor: actor.name,
            targetId: target.id, target: target.name, skill: card.name,
            word: real > 0 ? '治疗' : '回复', value: real, mp: mpReal,
        });
        // 记一笔「这件消耗品被用了」，收战时统一扣数量（战中途不写 MVU）
        if (card.item) {
            if (!Array.isArray(st.itemUses)) st.itemUses = [];
            st.itemUses.push(card.name);
        }
        return;
    }

    const res = strike(actor, target, card, rng);
    if (!res.hit) {
        pushLine(st, `${beatNo(st)}${actor.name}对${target.name}使用${card.name}${calcOf(res)}未造成伤害`);
        st.log.push({ round: st.round, beat: st.beat, actor: actor.name, target: target.name, skill: card.name, word: '失手', value: 0 });
        pushEvent(st, {
            kind: 'miss', actorId: actor.id, actor: actor.name,
            targetId: target.id, target: target.name, skill: card.name, word: '失手', value: 0,
        });
        return;
    }

    // 护盾先吃伤害，剩下的才扣血（卡里「临时护盾」照此实现）。
    // 忽盾（v1.10 §6.1）按百分比穿透护盾池。
    const absorbed = absorbShield(target, res.dmg, res.ignoreShieldPct);
    const real = applyHp(target, -(res.dmg - absorbed));

    // 反震：受击方反弹给攻击方（不致死，最低留 0）
    if (res.thorns > 0 && actor.alive) {
        const back = applyHp(actor, -res.thorns);
        if (back < 0) {
            pushLine(st, `${beatNo(st)}${target.name}［反震］${actor.name} 受到 −${Math.abs(back)} 点`);
            st.log.push({ round: st.round, beat: st.beat, actor: target.name, target: actor.name, skill: '反震', word: '反震', value: back });
        }
    }
    const tail = target.alive ? '' : ' 击倒';
    const crit = res.rate >= 2.0 ? '暴击' : '';
    const shieldNote = absorbed > 0 ? `（护盾吸收 ${absorbed}）` : '';
    pushLine(st, `${beatNo(st)}${actor.name}对${target.name}使用${card.name}${calcOf(res)}${target.name}受到−${Math.abs(real)}点伤害，剩余生命值${num(target.hp && target.hp.cur)}${shieldNote}${tail}`);
    st.log.push({
        round: st.round, beat: st.beat, actor: actor.name, target: target.name,
        skill: card.name, word: crit || res.word, value: -Math.abs(real), killed: !target.alive,
        shield: absorbed || 0,
    });
    pushEvent(st, {
        kind: 'hit', actorId: actor.id, actor: actor.name,
        targetId: target.id, target: target.name, skill: card.name,
        word: crit || res.word, value: -Math.abs(real), crit: !!crit, killed: !target.alive,
        glyph: card.glyph, dmgType: card.dmgType, shieldHit: absorbed || 0,
    });

    // 命中后触发特效：护盾/回复/持续伤害/控制/减命中/吸血…
    // 只结算引擎实现了的 id，其余留空（不假装生效）。
    applyOnHit(st, actor, target, card, res);
}

/**
 * 推进一击。legacy=true 时按 v2.0 的「一次调用 = 一回合」记账
 * （round 与 beat 同步 +1），保证旧接口与旧测试行为不变。
 */
function advance(st, orders, legacy) {
    if (!st || st.over) return st;
    if (!st.beatsPerRound) st.beatsPerRound = BEATS_PER_ROUND;

    st.beat = num(st.beat) + 1;
    if (legacy) {
        st.round = num(st.round) + 1;
        st.beatInRound = 0;
    } else {
        st.beatInRound = num(st.beatInRound) + 1;
        if (st.beatInRound === 1) ensurePlans(st);
    }

    const rng = rngFrom(st.seed + '#r' + st.beat);
    const order = initiativeOrder(st, rng);
    st.order = order.map(f => f.id);                     // UI 的行动轴要用这一击的真实顺序
    const byId = new Map((orders || []).filter(o => o && o.actorId).map(o => [o.actorId, o]));

    // 回合头（原型 §5.2）：先写「回合 N」，再写本击的行动顺序
    if (legacy || st.beatInRound === 1) {
        // 配牌模式下 st.round 是「已完成的轮数」，当前轮要从 1 起算
        const showRound = legacy ? Math.max(1, num(st.round)) : num(st.round) + 1;
        pushLine(st, '回合 ' + showRound);
        pushLine(st, '行动顺序：' + order.filter(a => a.alive).map(a => a.name).join(' › '));
    }

    order.forEach(actor => {
        if (!actor.alive || st.over) return;

        // 回合开始：持续伤害/回复先结算，随后状态递减；
        // 被眩晕/禁锢的单位本击直接失去行动（资源照常不扣，因为它没出牌）。
        const stunned = turnStartFor(st, actor);
        if (stunned) return;
        // 冷却不用递减：cd 存的是「最早可用的击号」，出牌时直接比 st.beat（v2.1 修复死字段）
        if (actor.guard > 0 && actor.guardBeat >= 0 && st.beat > actor.guardBeat) actor.guard = 0;

        const cards = cardsForBeat(st, actor, byId.get(actor.id), legacy);
        for (let i = 0; i < cards.length; i++) {
            if (!actor.alive || st.over) break;
            resolveCard(st, actor, cards[i], rng);
        }
    });

    if (!legacy && st.beatInRound >= st.beatsPerRound) {
        st.round = num(st.round) + 1;
        st.beatInRound = 0;
        st.plans = {};                                       // 下一轮重新配牌
    }

    checkEnd(st);
    return st;
}

/**
 * 执行一个回合（v2.0 兼容接口）：一次调用 = 一击。
 * @param {object} st 遭遇
 * @param {Array} orders [{actorId, targetId, skill, kind}]  skill 缺省 = 普攻
 */
function round(st, orders) { return advance(st, orders, true); }

/** 推进一击（配牌模式）。 */
function step(st) { return advance(st, null, false); }

/** 推完本轮剩余击（中途结束就停）。 */
function runRound(st) {
    if (!st || st.over) return st;
    const r0 = num(st.round);
    let guard = 0;
    while (!st.over && num(st.round) === r0 && guard++ < 12) advance(st, null, false);
    return st;
}

function pushLine(st, line) {
    st.lines.push(line);
}

function checkEnd(st) {
    const e = st.enemies.some(f => f.alive);
    const a = st.allies.some(f => f.alive);
    if (!e) finish(st, '敌方全灭');
    else if (!a) finish(st, '我方全灭');
    return st.over;
}

function finish(st, outcome) {
    if (st.over) return st;
    st.over = true;
    st.outcome = outcome;
    return st;
}

/**
 * 战果经验：只按世界规则包里的成长规则算，不假定「一般 RPG」。
 *   exp = Σ(每个被击败敌人) expPerLevel × 敌人等级 × (1 + levelGapBonus × 等级差)
 * 等级差 = 敌人等级 − 主角等级；低于主角的怪收益递减，但不为零。
 * 我方全灭（败）不给经验；撤离只算已经击杀的那些。
 */
function expFromBattle(st, progression) {
    if (!st) return 0;
    const p = progression || {};
    const per = Math.max(1, num(p.expPerLevel, 20) || 20);
    const gap = num(p.levelGapBonus, 0);
    const me = (st.allies && st.allies[0]) || null;
    const myLv = Math.max(1, num(me && me.level, 1) || 1);
    let total = 0;
    (st.enemies || []).forEach(e => {
        if (!e || e.alive) return;                 // 只算被打倒的
        const lv = Math.max(1, num(e.level, 1) || 1);
        const mod = Math.max(0.2, 1 + gap * (lv - myLv));
        total += Math.round(per * lv * mod);
    });
    if (st.over && /我方全灭/.test(String(st.outcome || ''))) return 0;
    return Math.max(0, total);
}

/** 战报：给正文 AI 的那段。一击一行、`[n]` 是击号；
 *  行式词汇表见 docs/交接说明_v2.1.0.md §7.7（命中/暴击/擦伤/失手/治疗/生效/未能出手/无目标/据守/脱离）。
 *  编号用「击」：一击就是一回合，与 v2.0 的对外口径完全一致，协议不用改。
 */
function report(st) {
    if (!st) return '';
    const body = st.lines.slice();
    const beats = Math.max(1, num(st.beat, st.round));

    // 结算统计（结算面板的四格）
    const allyIds = {};
    (st.allies || []).forEach(f => { allyIds[f.id] = 1; });
    let dealt = 0, taken = 0, healed = 0, heaviest = 0;
    (st.events || []).forEach(e => {
        const v = Math.abs(num(e && e.value));
        if (!v) return;
        if (e.kind === 'hit') {
            if (allyIds[e.actorId]) { dealt += v; if (v > heaviest) heaviest = v; }
            if (allyIds[e.targetId]) taken += v;
        } else if (e.kind === 'heal') {
            if (allyIds[e.actorId] || allyIds[e.targetId]) healed += v;
        }
    });
    const alive = (st.allies || []).filter(f => f.alive).length;
    const total = (st.allies || []).length || 1;

    /*
     * 注入排版（用户 2026-12-11 定稿，逐字对齐）：
     *   回合 1
     *   行动顺序：艾拉 › 林言 › 布兰
     *   01艾拉对雪原游魂使用掠影突刺［d20 14 + 命中 8 − 闪避 4 = 18，命中］雪原游魂受到−192点伤害，剩余生命值3108
     *   战斗结果:
     *   胜 . 敌方全灭 · 用时 9 击 · 友方存活 4 / 4
     *   友方剩余状态
     *   林言HP 1026/1560MP 610/700SP 390/500
     *   获得奖励:
     *   获得经验: 320 获得物品: [材料][优秀]霜铁碎片 ×1银币 ×12
     *
     * 注意：行内**不加空格**（纯文本注入，空格会把一段拆成多句），
     * 只有检定式内部保留空格，因为那是给人读的算式。
     */
    const lines = body.slice();

    if (st.over) {
        const verdict = /撤离|脱离/.test(String(st.outcome || '')) ? '逃' : (/我方全灭/.test(String(st.outcome || '')) ? '败' : '胜');
        lines.push('战斗结果:');
        lines.push(verdict + ' . ' + String(st.outcome || '') + ' · 用时 ' + beats + ' 击 · 友方存活 ' + alive + ' / ' + total);
        lines.push('友方剩余状态');
        (st.allies || []).forEach(f => {
            const hp = f.hp || {}, mp = f.mp || {}, sp = f.sp || {};
            let line = f.name + 'HP ' + num(hp.cur) + '/' + num(hp.max);
            if (num(mp.max) > 0) line += 'MP ' + num(mp.cur) + '/' + num(mp.max);
            if (num(sp.max) > 0) line += 'SP ' + num(sp.cur) + '/' + num(sp.max);
            if (!f.alive) line += '（倒）';
            lines.push(line);
        });
        const rewards = st.rewards || {};
        const loot = (Array.isArray(rewards.loot) ? rewards.loot : []).map(x => {
            if (!x) return '';
            const tag = (x.type ? '[' + x.type + ']' : '') + (x.quality ? '[' + x.quality + ']' : '');
            return tag + String(x.name || x.n || '') + ' ×' + num(x.qty || x.count, 1);
        }).filter(Boolean);
        const exp = num(rewards.exp);
        if (exp > 0 || loot.length) {
            lines.push('获得奖励:');
            const bits = [];
            if (exp > 0) bits.push('获得经验: ' + exp);
            if (loot.length) bits.push('获得物品: ' + loot.join(''));
            lines.push(bits.join(' '));
        }
        const foes = (st.enemies || []).filter(f => f.alive).map(f => f.name);
        if (foes.length) lines.push('敌方存活: ' + foes.join('、'));
    } else {
        lines.push('战斗结果:');
        lines.push('续 · 第 ' + beats + ' 击结束 · 未分胜负 · 友方存活 ' + alive + ' / ' + total);
    }

    return lines.join('\n');
}
/** 一句话摘要（UI 用）。 */
function summary(st) {
    if (!st) return '';
    const hp = f => `${f.name} ${f.hp.cur}/${f.hp.max}`;
    const round = Math.max(1, num(st.round, st.beat));
    const beat = st.beatInRound ? `第 ${st.beatInRound} 击` : '';
    return [`第 ${round} 轮`, beat, st.allies.map(hp).join('、'), `敌 ${st.enemies.filter(f => f.alive).length}`]
        .filter(Boolean).join(' · ');
}

export { expFromBattle };
export const TIER_COEF_LIST = TIER_COEF;
export const GRADE_LIST = GRADE_TABLE;

export default {
    TIER_COEF, GRADE_TABLE, DEF_K, BEATS_PER_ROUND, QUALITY_CD,
    hash32, rngFrom,
    createFighter, buildEncounter, round, step, runRound, strike, rate,
    report, summary, checkEnd, finish, allFighters,
    applyHp, resistOf, tierIndexOf, normAttrs,
    // v2.1 配牌层
    toCard, basicCard, defendCard, fleeCard, cardsOf, cardByName, asCard,
    normalizeSlot, normalizeDeck, validateDeck, checkCard, plan, autoDeal,
    ensurePlans, findFighter, pickPlayTarget,
    // v2.5 词条与特效（mods / effects）
    aggMods, modsFor, modsWith, absorbShield, addStatus, turnStartFor, applyOnHit, expFromBattle,
    // v2.18 新词条（v1.10 · 61 条）通路
    lexEntries, lexSum, lexAt, lexAttrOf, lexAsMods, preDefend, lexBuffMods, resolveCard, applySelfLex,
};
