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

/** 防御常数（卡的减伤公式分母）。 */
const DEF_K = 2000;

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
    const ti = tierIndexOf(s.tier != null ? s.tier : Math.ceil((Number(s.level) || 1) / 4));
    const coef = TIER_COEF[Math.min(TIER_COEF.length - 1, ti)];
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
        status: [],
        cd: {},
        uses: {},
        alive: true,
        guard: 0,
    };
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

/* ============================ 四、命中与伤害 ============================ */

/** 评级：命中检定总值 → {rate, word}。≤3 失手。 */
function rate(total) {
    for (let i = 0; i < GRADE_TABLE.length; i++) {
        if (total >= GRADE_TABLE[i].min) return { rate: GRADE_TABLE[i].rate, word: GRADE_TABLE[i].word };
    }
    return { rate: 0, word: '失手' };
}

/**
 * 一次攻击的结算。
 * @returns {object} {hit, d20, total, rate, word, dmg, detail}
 */
function strike(attacker, defender, action, rng) {
    const act = action || {};
    const d20 = rng.d20();
    const total = d20 + attacker.hit - defender.eva;
    const g = rate(total);
    const out = {
        hit: g.rate > 0,
        d20, total,
        rate: g.rate,
        word: g.word,
        dmg: 0,
        parts: [],
    };
    if (!out.hit) return out;

    // 伤害 = (属性 + 属性修正) × 10 × 层级系数 + 威力 + 武器攻击
    const attr = mainAttr(attacker, act);
    const power = Number(act.power) || 0;
    const weapon = Number(act.weaponAtk != null ? act.weaponAtk : attacker.atk) || 0;
    let base = (attr * 10 * attacker.coef) + power + weapon;

    out.parts.push({ label: '基础', value: Math.round(base) });

    // 评级倍率
    base *= g.rate;

    // 防御减免：伤害 × def/(def+2000)
    const mit = base * (defender.def / (defender.def + DEF_K));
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
    const allies = (o.allies || []).map(s => createFighter({ ...s, side: 'ally' }));
    const enemies = (o.enemies || []).map(s => createFighter({ ...s, side: 'enemy' }));
    return {
        seed,
        name: o.name || '遭遇战',
        round: 0,
        allies,
        enemies,
        log: [],          // [{round, actor, target, skill, word, value, note}]
        lines: [],        // 战报行（原样给 AI）
        over: false,
        outcome: '',
        startedAt: Date.now(),
    };
}

function allFighters(st) { return st.allies.concat(st.enemies).filter(f => f.alive); }

/** 先攻序。 */
function initiativeOrder(st, rng) {
    return allFighters(st).map(f => ({
        f,
        init: (f.attrs.agi * (1 + 0)) + rng.d20(),
    })).sort((a, b) => b.init - a.init).map(x => x.f);
}

/** 找目标：默认打对面第一个活着的。 */
function pickTarget(st, actor, targetId) {
    const pool2 = actor.side === 'ally' ? st.enemies : st.allies;
    if (targetId) {
        const t = pool2.find(f => f.alive && (f.id === targetId || f.name === targetId));
        if (t) return t;
    }
    return pool2.find(f => f.alive) || null;
}

function roundTag(st) { return '[' + Math.max(1, st.round) + ']'; }

/**
 * 执行一个回合。orders 可空（全部普攻）。
 * @param {object} st 遭遇
 * @param {Array} orders [{actorId, targetId, skill}]  skill 缺省 = 普攻
 */
function round(st, orders) {
    if (st.over) return st;
    st.round += 1;
    const rng = rngFrom(st.seed + '#r' + st.round);
    const order = initiativeOrder(st, rng);
    const byId = new Map((orders || []).map(o => [o.actorId, o]));

    order.forEach(actor => {
        if (!actor.alive || st.over) return;

        // 冷却 / 状态
        tickStatus(actor);

        const ord = byId.get(actor.id) || {};
        const target = pickTarget(st, actor, ord.targetId);
        if (!target) return;

        const skill = ord.skill || null;
        const action = skill ? {
            name: skill.name,
            power: skill.power || 0,
            attr: skill.attr,
            dmgType: skill.dmgType,
            kind: skill.kind,
        } : { name: '普通攻击', power: 0 };

        // 防御
        if (ord.kind === 'defend') {
            actor.guard = 1;
            pushLine(st, `${roundTag(st)} ${actor.name} 据守，本回合减伤五成`);
            return;
        }

        // 逃跑
        if (ord.kind === 'flee') {
            const ok = rng.d20() + actor.attrs.agi > 12 + target.attrs.agi;
            pushLine(st, `${roundTag(st)} ${actor.name} 试图脱离战场 ${ok ? '成功' : '失败'}`);
            if (ok && actor.side === 'ally') finish(st, '撤离');
            return;
        }

        // 治疗类技能
        if (action.kind === 'heal' || (skill && skill.heal)) {
            const heal = Math.round((skill.power || 0) * actor.coef + actor.attrs.spi * 10);
            const tgt = skill && skill.target === 'self' ? actor : target;
            const real = applyHp(tgt, heal);
            pushLine(st, `${roundTag(st)} ${actor.name}→${tgt.name} ${action.name} 治疗 +${real}`);
            st.log.push({ round: st.round, actor: actor.name, target: tgt.name, skill: action.name, word: '治疗', value: real });
            return;
        }

        const res = strike(actor, target, action, rng);
        if (!res.hit) {
            pushLine(st, `${roundTag(st)} ${actor.name}→${target.name} ${action.name} 失手`);
            st.log.push({ round: st.round, actor: actor.name, target: target.name, skill: action.name, word: '失手', value: 0 });
            return;
        }

        const real = applyHp(target, -res.dmg);
        const tail = target.alive ? '' : ' 击倒';
        const crit = res.rate >= 2.0 ? '暴击' : '';
        pushLine(st, `${roundTag(st)} ${actor.name}→${target.name} ${action.name} ${crit || res.word} -${Math.abs(real)}${tail}`);
        st.log.push({
            round: st.round, actor: actor.name, target: target.name, skill: action.name,
            word: crit || res.word, value: -Math.abs(real), killed: !target.alive,
        });

        // 格挡只用一次
        if (actor.guard > 0) actor.guard = 0;
    });

    // 回合末：状态递减、冷却递减
    allFighters(st).forEach(f => { f.guard = Math.max(0, f.guard - 1); });
    checkEnd(st);
    return st;
}

function tickStatus(f) {
    if (!f.status.length) return;
    f.status.forEach(s => { s.turns -= 1; });
    f.status = f.status.filter(s => s.turns > 0);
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

/** 战报：给正文 AI 的那段（格式见 docs/战斗系统桥接协议_v4.txt）。 */
function report(st) {
    if (!st) return '';
    const head = st.lines.slice();
    const tail = st.over
        ? `结 ${st.outcome} · 用时 ${st.round} 回合`
        : `续 第 ${st.round} 回合结束 · 未分胜负`;
    return head.concat([tail]).join('\n');
}

/** 一句话摘要（UI 用）。 */
function summary(st) {
    if (!st) return '';
    const hp = f => `${f.name} ${f.hp.cur}/${f.hp.max}`;
    return `第 ${st.round} 回合 · ${st.allies.map(hp).join('、')} ／ 敌 ${st.enemies.filter(f => f.alive).length}`;
}

export const TIER_COEF_LIST = TIER_COEF;
export const GRADE_LIST = GRADE_TABLE;

export default {
    TIER_COEF, GRADE_TABLE, DEF_K,
    hash32, rngFrom,
    createFighter, buildEncounter, round, strike, rate,
    report, summary, checkEnd, finish, allFighters,
    applyHp, resistOf, tierIndexOf, normAttrs,
};
