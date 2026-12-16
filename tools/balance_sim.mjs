/**
 * tools/balance_sim.mjs — 战斗数值平衡体检（只读分析，不改游戏数据）
 * 用法：node tools/balance_sim.mjs [--n=400] [--section=all|hit|tier|lex|affix|stress]
 *
 * 口径依据：
 *   - 角色五维 / 资源：角色卡《角色生成》→ src/core_numbers.js（attrsForLevel / poolsFor）
 *   - 装备 / 技能基础值：《核心数值总表》→ EQUIP_ATKDEF / EQUIP_HP / POWER_RANGE
 *   - 敌人基准：core/battle_signal.js BANDS（正文 AI 只给名字/等级时的默认值）
 *   - 结算：src/combat-v7.js 真引擎（不另写公式）
 */
import C from '../src/combat-v7.js';
import { LEXICON, LEXICON_BY_ID, valueAt, usableAt } from '../src/lexicon_data.js';
import * as N from '../src/core_numbers.js';
import { BANDS, bandOf, parseSignalBody } from '../core/battle_signal.js';

const args = Object.fromEntries(process.argv.slice(2).map(a => {
    const m = a.match(/^--([^=]+)=(.*)$/);
    return m ? [m[1], m[2]] : [a.replace(/^--/, ''), true];
}));
const SECTION = String(args.section || 'all');
const N_ITER = Number(args.n || 300);

const ATTRS = ['str', 'agi', 'con', 'int', 'spi'];
const ATTR_CN = { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神' };
const mid = (r) => (r ? Math.round((r[0] + r[1]) / 2) : 0);
const pct = (x, d = 1) => (x * 100).toFixed(d) + '%';
const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1);
const f0 = (x) => String(Math.round(x));
const pad = (s, n) => String(s).padEnd(n);
const padL = (s, n) => String(s).padStart(n);

/* ============================ 随机 ============================ */
function rc4(seed) {
    let s = 0;
    for (let i = 0; i < String(seed).length; i++) s = (Math.imul(s, 31) + String(seed).charCodeAt(i)) | 0;
    return () => {
        s = (s + 0x6D2B79F5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/* ============================ 评级分布（解析） ============================ */
/** 命中总值 = d20 + diff；返回失手率 / 各档占比 / 平均伤害倍率。 */
export function gradeDist(diff) {
    const dist = {};
    let miss = 0, sum = 0, crit = 0;
    for (let d = 1; d <= 20; d++) {
        const total = d + diff;
        let word = '失手', rate = 0;
        for (const g of C.GRADES) if (total >= g.min) { word = g.word; rate = g.rate; break; }
        dist[word] = (dist[word] || 0) + 1;
        if (!rate) miss++;
        else if (rate >= 1.3) crit++;
        sum += rate;
    }
    return { diff, missRate: miss / 20, critRate: crit / 20, eRate: sum / 20, dist };
}

/* ============================ 标准单位构造 ============================ */
function tierOf(lv) { return Math.max(1, Math.min(7, Math.ceil(lv / 4))); }
function qIdx(lv) { return Math.min(6, tierOf(lv)); } // 1..6

/**
 * 按角色卡公式造一个「合法角色」：
 *   五维 = attrsForLevel；HP/MP/SP = poolsFor；装备取同品质中位；技能取同品质中位威力。
 */
export function cardUnit(id, side, level, o = {}) {
    const q = qIdx(level);
    const attrs = o.attrs || N.attrsForLevel(level, o.talent || 'normal');
    if (o.attrBoost) ATTRS.forEach(k => { attrs[k] = (attrs[k] || 0) + (o.attrBoost[k] || 0); });
    const pools = N.poolsFor(attrs, level);
    const wMid = mid(N.EQUIP_ATKDEF[q - 1]);
    const armorMid = mid(N.EQUIP_ATKDEF[q - 1]);
    const hpAdd = mid(N.EQUIP_HP[q - 1]);
    const hpMax = Math.round((o.hpMax != null ? o.hpMax : pools.hp + hpAdd));
    const mpMax = Math.round(o.mpMax != null ? o.mpMax : pools.mp);
    const spMax = Math.round(o.spMax != null ? o.spMax : pools.sp);
    const atk = o.atk != null ? o.atk : (o.noWeapon ? 0 : wMid);
    const def = o.def != null ? o.def : (o.noArmor ? 0 : armorMid);
    const power = o.power != null ? o.power : mid(N.POWER_RANGE[q - 1]);
    const skills = [];
    if (o.skill !== false) {
        skills.push({
            name: o.skillName || '标准攻击',
            kind: 'atk', quality: N.QUALITIES[q - 1], target: '单体敌方',
            attr: o.attr || 'str', dmgType: o.dmgType || '物理',
            power, pct: o.pct != null ? o.pct : 1, hits: o.hits || 1,
            cost: { mp: 0, sp: 0 },
            lex: o.skillLex || [],
            effectText: o.skillText || '',
        });
    }
    if (o.extraSkill) skills.push(o.extraSkill);
    return {
        id, name: o.name || id, side, level,
        attrs, hp: { cur: hpMax, max: hpMax }, mp: { cur: mpMax, max: mpMax }, sp: { cur: spMax, max: spMax },
        atk, def,
        hit: o.hit != null ? o.hit : 0,
        eva: o.eva != null ? o.eva : 0,
        lex: (o.lex || []).slice(),
        skills,
        items: o.items || [],
        auraLex: o.auraLex || [],
    };
}

/** 正文 AI 只报「名字 + 等级」时，BATTLE_SIGNAL 默认给出的敌人。 */
export function signalEnemy(id, level, o = {}) {
    const b = Math.round(8 + tierOf(level) * 4);
    const a = o.attrs || {
        str: b, agi: Math.max(1, b - 2), con: Math.max(1, b - 1),
        int: Math.max(4, b - 6), spi: Math.max(4, b - 5),
    };
    const band = bandOf(level);
    const hp = o.hpMax != null ? o.hpMax : band.hp;
    const atk = o.atk != null ? o.atk : band.atk;
    const def = o.def != null ? o.def : band.def;
    return {
        id, name: o.name || id, side: 'enemy', level,
        attrs: a, hp: { cur: hp, max: hp }, mp: { cur: 1000, max: 1000 }, sp: { cur: 1000, max: 1000 },
        atk, def,
        hit: o.hit != null ? o.hit : 0, eva: o.eva != null ? o.eva : 0,
        lex: (o.lex || []).slice(), skills: o.skills || [], items: [],
    };
}

/* ============================ 跑一场（双方自动） ============================ */
export function runOne(seed, allies, enemies, maxActions = 4000) {
    const st = C.createBattle({ seed: String(seed), allies, enemies });
    C.runAuto(st, maxActions);
    const hero = st.allies[0];
    const eHp = st.enemies.reduce((s, f) => s + Math.max(0, f.hp.cur), 0);
    const eMax = st.enemies.reduce((s, f) => s + f.hp.max, 0) || 1;
    const aHp = st.allies.reduce((s, f) => s + Math.max(0, f.hp.cur), 0);
    const aMax = st.allies.reduce((s, f) => s + f.hp.max, 0) || 1;
    const hits = st.events.filter(e => e.kind === 'hit').length;
    const misses = st.events.filter(e => e.kind === 'miss').length;
    return {
        over: st.over, outcome: st.outcome, win: st.over && !/我方全灭/.test(st.outcome) && /敌方全灭/.test(st.outcome),
        rounds: st.round, acts: st.beat, heroHpPct: hero.hp.cur / hero.hp.max, allyHpPct: aHp / aMax,
        enemyHpPct: eHp / eMax, dealt: st.stat.dealt, taken: st.stat.taken, hits, misses,
        st,
    };
}

function duelStats(label, makeAllies, makeEnemies, n = N_ITER) {
    let win = 0, rounds = 0, heroHp = 0, dealt = 0, taken = 0, hits = 0, misses = 0, over = 0, acts = 0;
    for (let i = 0; i < n; i++) {
        const r = runOne('bal:' + label + ':' + i, makeAllies(), makeEnemies());
        if (r.win) win++;
        if (r.over) over++;
        rounds += r.rounds; heroHp += r.heroHpPct; dealt += r.dealt; taken += r.taken;
        hits += r.hits; misses += r.misses; acts += r.acts;
    }
    return {
        n, winRate: win / n, overRate: over / n,
        rounds: rounds / n, acts: acts / n, heroHp: heroHp / n,
        dealt: dealt / n, taken: taken / n, hitRate: hits / Math.max(1, hits + misses),
        hits: hits / n, misses: misses / n,
    };
}

/* ============================ 场景 ============================ */

function printHeader(t) { console.log('\n' + '='.repeat(86) + '\n' + t + '\n' + '='.repeat(86)); }

/* ---------------- A. 命中 / 闪避 曲线 ---------------- */
function sectionHit() {
    printHeader('A. 命中−闪避 差值 → 评级分布（结算只掷 1d20，无层级优劣势）');
    console.log(pad('差值', 6) + padL('失手', 8) + padL('擦伤.3', 9) + padL('勉强.8', 9) + padL('有效1.0', 9) + padL('暴击1.3', 9) + padL('强暴1.6', 9) + padL('超暴2.0', 9) + padL('期望倍率', 10) + padL('相对0', 8));
    for (let d = -12; d <= 20; d += 2) {
        const g = gradeDist(d);
        const cnt = (w) => (g.dist[w] || 0) / 20;
        const row = pad(d >= 0 ? '+' + d : String(d), 6)
            + padL(pct(g.missRate, 0), 8) + padL(pct(cnt('擦伤'), 0), 9) + padL(pct(cnt('勉强'), 0), 9)
            + padL(pct(cnt('有效'), 0), 9) + padL(pct(cnt('暴击'), 0), 9) + padL(pct(cnt('强暴击'), 0), 9)
            + padL(pct(cnt('超暴击'), 0), 9) + padL(g.eRate.toFixed(3), 10)
            + padL((g.eRate / gradeDist(0).eRate).toFixed(2) + 'x', 8);
        console.log(row);
    }
    const g0 = gradeDist(0), g10 = gradeDist(10);
    console.log(`\n基准（差值 0）期望伤害倍率 ${g0.eRate.toFixed(3)} / 失手 ${pct(g0.missRate, 0)}；差值 +10 时 ${g10.eRate.toFixed(3)} / 失手 ${pct(g10.missRate, 0)} → 期望伤害 ×${(g10.eRate / g0.eRate).toFixed(2)}`);
    const step = [];
    for (let d = 0; d <= 15; d++) step.push(`${d}:${gradeDist(d).eRate.toFixed(3)}`);
    console.log('每 +1 命中差值：' + step.join(' '));
}

/* ---------------- B. 层级基准：合法角色 vs 默认敌人 / 镜像 ---------------- */
function tierRow(level) {
    const q = qIdx(level);
    const attrs = N.attrsForLevel(level, 'normal');
    const pools = N.poolsFor(attrs, level);
    const coef = N.TIER_COEF[tierOf(level) - 1];
    const w = mid(N.EQUIP_ATKDEF[q - 1]);
    const def = mid(N.EQUIP_ATKDEF[q - 1]);
    const hpEquip = mid(N.EQUIP_HP[q - 1]);
    const power = mid(N.POWER_RANGE[q - 1]);
    const base = attrs.str * 10 * coef + power + w;
    const armor = N.armorReduceRate(def);
    return { level, tier: tierOf(level), q, quality: N.QUALITIES[q - 1], attrs, pools, coef, weapon: w, armor: def, hpEquip, power, base, armorRate: armor };
}

function sectionTier() {
    printHeader('B. 各层级单挑：按卡内公式生成的角色 vs 正文信号默认敌人（100% 自动，同等级 1v1）');
    console.log(pad('Lv/品质', 12) + pad('角色HP', 8) + pad('敌HP', 8) + pad('角色普攻基伤', 12) + pad('敌基伤', 8)
        + pad('护甲减伤', 8) + pad('胜率', 7) + pad('回合', 6) + pad('行动', 6) + pad('余血', 7) + pad('命中率', 7));
    const levels = [1, 4, 6, 8, 10, 12, 13, 16, 17, 20, 21, 24];
    for (const lv of levels) {
        const t = tierRow(lv);
        const makeHero = () => cardUnit('hero', 'ally', lv, {});
        const makeFoe = () => signalEnemy('foe', lv);
        const foe = signalEnemy('foe', lv);
        const foeBase = foe.attrs.str * 10 * t.coef + foe.atk;
        const s = duelStats('tier' + lv, () => [makeHero()], () => [makeFoe()], Math.min(N_ITER, 200));
        console.log(
            pad(`Lv${lv}/${t.quality}`, 12) + pad(f0(t.pools.hp + t.hpEquip), 8) + pad(f0(bandOf(lv).hp), 8)
            + pad(f0(t.base), 12) + pad(f0(foeBase), 8) + pad(pct(t.armorRate, 0), 8)
            + pad(pct(s.winRate, 0), 7) + pad(f1(s.rounds), 6) + pad(f1(s.acts), 6)
            + pad(pct(s.heroHp, 0), 7) + pad(pct(s.hitRate, 0), 7)
        );
    }
    console.log('\n注：「角色普攻基伤」= 标准攻击（同品质中位威力）未计评级/护甲的原始基伤；敌基伤 = 信号默认敌人仅普攻（power 0）的基伤。');
}

function sectionMirror() {
    printHeader('C. 同层级镜像（双方同样按卡内公式生成，各 1 个普攻技，含护甲减免）');
    console.log(pad('Lv/品质', 12) + pad('HP', 8) + pad('单发期望伤害', 12) + pad('击杀需要出牌', 12) + pad('实战回合', 8) + pad('先手胜率', 8) + pad('平均行动', 8));
    for (const lv of [1, 4, 6, 8, 10, 12, 13, 16, 17, 20, 21, 24]) {
        const t = tierRow(lv);
        const hp = t.pools.hp + t.hpEquip;
        // 单发期望：基伤 × 基准评级 0.695 × (1-护甲)
        const expect = t.base * gradeDist(0).eRate * (1 - t.armorRate);
        const s = duelStats('mirror' + lv, () => [cardUnit('A', 'ally', lv, {})], () => [cardUnit('B', 'enemy', lv, {})], Math.min(N_ITER, 200));
        console.log(
            pad(`Lv${lv}/${t.quality}`, 12) + pad(f0(hp), 8) + pad(f0(expect), 12) + pad(f1(hp / expect), 12)
            + pad(f1(s.rounds), 8) + pad(pct(s.winRate, 0), 8) + pad(f1(s.acts), 8)
        );
    }
}

/* ---------------- D. 虎头：战斗测试页默认值 ---------------- */
function sectionLab() {
    printHeader('D. 设置页「战斗测试」默认数据 vs 卡内角色公式（Lv5–7）');
    const labHero = {
        id: 'hero', name: '测试者', level: 6, attrs: { str: 60, agi: 45, con: 45, int: 35, spi: 35 },
        hp: { cur: 2400, max: 2400 }, mp: { cur: 800, max: 800 }, sp: { cur: 600, max: 600 },
        atk: 180, def: 160, hit: 18, eva: 6,
        skills: [{ name: '试炼重击', kind: 'atk', power: 320, pct: 1, target: '单体敌方' },
            { name: '霜环', kind: 'atk', power: 180, pct: 0.6, target: '全体敌方', aoe: true }],
    };
    const labFoes = [
        { name: '测试守卫', level: 5, attrs: { str: 30, agi: 15, con: 25, int: 10, spi: 10 }, hp: { cur: 1800, max: 1800 }, atk: 120, def: 180, hit: 8, eva: 2 },
        { name: '测试游魂', level: 6, attrs: { str: 15, agi: 25, con: 15, int: 30, spi: 30 }, hp: { cur: 1200, max: 1200 }, atk: 150, def: 100, hit: 12, eva: 8 },
        { name: '测试巨兽', level: 7, attrs: { str: 45, agi: 10, con: 40, int: 8, spi: 8 }, hp: { cur: 3600, max: 3600 }, atk: 210, def: 260, hit: 7, eva: 1 },
    ];
    const cardH = N.poolsFor(N.attrsForLevel(6, 'normal'), 6);
    console.log(`测试页主角：Lv6 五维 60/45/45/35/35，HP 2400；按卡内公式 Lv6 正常天赋应为 五维 ${JSON.stringify(N.attrsForLevel(6, 'normal'))}，HP ${cardH.hp}（体${N.attrsForLevel(6, 'normal').con}×100×2 + 五维和）`);
    console.log(`测试页主角 HP 2400 与自己体质 45 的公式值 ${N.poolsFor({ str: 60, agi: 45, con: 45, int: 35, spi: 35 }, 6).hp} 不一致（是手填值）`);
    console.log('五维对比 Lv6：卡内公式(正常天赋) ' + JSON.stringify(N.attrsForLevel(6, 'normal')) + ' ｜ Lv6(异禀 25 点) ' + JSON.stringify(N.attrsForLevel(6, 'rare')));
    for (const f of labFoes) {
        const fa = N.attrsForLevel(f.level, 'normal');
        console.log(`  ${f.name} Lv${f.level}: 测试页五维 ${JSON.stringify(f.attrs)} HP ${f.hp.max}；卡内公式五维约 ${JSON.stringify(fa)}，HP 约 ${N.poolsFor(fa, f.level).hp}；该层级 NPC 单项极值 ${N.attrCapOf(f.level)}`);
    }
    // 用测试页默认数据打一场
    const s = duelStats('lab', () => [labHero], () => labFoes, Math.min(N_ITER, 200));
    console.log(`测试页默认对局：胜率 ${pct(s.winRate, 0)}，平均 ${f1(s.rounds)} 回合 / ${f1(s.acts)} 行动，主角余血 ${pct(s.heroHp, 0)}，命中率 ${pct(s.hitRate, 0)}`);
    // 卡内公式角色放进测试页默认对局
    const s2 = duelStats('lab_vs_card', () => [cardUnit('hero', 'ally', 6, {})], () => labFoes, Math.min(N_ITER, 200));
    console.log(`按卡内公式的 Lv6 角色打测试页三只怪：胜率 ${pct(s2.winRate, 0)}，平均 ${f1(s2.rounds)} 回合 / ${f1(s2.acts)} 行动，主角余血 ${pct(s2.heroHp, 0)}`);
}

/* ---------------- E. 词条静态估值（1 词缀名额 = 多少「标准一击」） ---------------- */
function baseline(q) {
    const level = q * 4;
    const attrs = N.attrsForLevel(level, 'normal');
    const pools = N.poolsFor(attrs, level);
    const coef = N.TIER_COEF[q - 1];
    const atk = mid(N.EQUIP_ATKDEF[q - 1]);
    const def = mid(N.EQUIP_ATKDEF[q - 1]);
    const hpEq = mid(N.EQUIP_HP[q - 1]);
    const power = mid(N.POWER_RANGE[q - 1]);
    const raw = attrs.str * 10 * coef + power + atk;
    const armorRate = N.armorReduceRate(def);
    const g0 = gradeDist(0);
    const osh = raw * g0.eRate * (1 - armorRate);
    const hp = pools.hp + hpEq;
    return { q, level, attrs, pools, coef, atk, def, hpEq, power, raw, armorRate, osh, hp, pHit: 1 - g0.missRate, g0 };
}
function initWinProb(v) {
    let w = 0;
    for (let a = 1; a <= 20; a++) for (let b = 1; b <= 20; b++) if (a + v > b) w++;
    return w / 400;
}
function resistChance(level, con, resist = 0) {
    const T = 12 + level * 0.3 - con * 0.02 - resist;
    const need = Math.max(1, Math.ceil(T));
    if (need > 20) return 0;
    if (need <= 1) return 1;
    return (21 - need) / 20;
}

/**
 * 单条词条在指定层级的「等效标准一击数」（OSH = 同层标准攻击的期望伤害）。
 * @returns {{osh:number, text:string}}
 */
function valueOf(entry, lv, b) {
    const v = valueAt(entry, lv);
    if (v == null) return { osh: 0, text: '—' };
    const g = (d) => gradeDist(d).eRate;
    const ratio = b.osh ? b.hp / b.osh : 0;        // 1 条命 = 多少标准一击
    const r0 = b.g0.eRate;
    switch (entry.hook) {
        case 'flat_dmg': return { osh: (v * b.pHit) / b.raw, text: `+${v} 固定（计入评级后、护甲前）` };
        case 'true_dmg': return { osh: v / b.osh, text: `+${v} 真实伤害（无视减免，每击）` };
        case 'armor_pen': {
            const r2 = N.armorReduceRate(b.def * (1 - v / 100));
            return { osh: (1 - r2) / (1 - b.armorRate) - 1, text: `破甲${v}%：护甲减免 ${pct(b.armorRate, 0)}→${pct(r2, 0)}` };
        }
        case 'ignore_shield': return { osh: v / 100, text: `忽盾${v}%：仅对有盾目标，上限约 1 击` };
        case 'hit_up': return { osh: g(v) / r0 - 1, text: `命中+${v}：差值 0→+${v}，期望倍率 ${r0.toFixed(3)}→${g(v).toFixed(3)}` };
        case 'hit_down': return { osh: (r0 - g(-v)) / r0, text: `命中-${v}：敌方差值 0→-${v}` };
        case 'eva_up': return { osh: (r0 - g(-v)) / r0, text: `闪避+${v}：受击差值 0→-${v}，期望倍率 ${r0.toFixed(3)}→${g(-v).toFixed(3)}` };
        case 'eva_down': return { osh: g(v) / r0 - 1, text: `闪避-${v}：我方差值 0→+${v}` };
        case 'init_up': {
            const p1 = initWinProb(v), p0 = initWinProb(0);
            return { osh: (p1 - p0) * 1, text: `先攻+${v}：先手率 ${pct(p0, 0)}→${pct(p1, 0)}（按 1 击节奏估值）` };
        }
        case 'resist_up': {
            const p0 = resistChance(b.level, b.attrs.con, 0), p1 = resistChance(b.level, b.attrs.con, v);
            return { osh: (p1 - p0) * 1, text: `抵抗+${v}：抗性 ${pct(p0, 0)}→${pct(p1, 0)}` };
        }
        case 'resist_down': {
            const p0 = resistChance(b.level, b.attrs.con, 0), p1 = resistChance(b.level, b.attrs.con, -v);
            return { osh: (p0 - p1) * 1, text: `抵抗-${v}：敌方抵抗 ${pct(p0, 0)}→${pct(p1, 0)}` };
        }
        case 'check_up': {
            const dmg = (v * 10 * b.coef) / b.raw;
            return { osh: dmg, text: `检定+${v}：五维 +${v}（基伤 +${v * 10 * b.coef}，占 ${pct(dmg, 1)}）` };
        }
        case 'check_down': {
            const dmg = (v * 10 * b.coef) / b.raw;
            return { osh: dmg, text: `检定-${v}：目标五维 -${v}（其基伤 -${pct(dmg, 1)}，且对抗 -${v}）` };
        }
        case 'heal': return { osh: (v / 100) * ratio, text: `回复 ${v}% 最大生命` };
        case 'shield': return { osh: (v / 100) * ratio, text: `护盾 ${v}% 最大生命（2 回合）` };
        case 'fortify': return { osh: 2 * (v / 100), text: `坚固 ${v}% 减伤（默认 2 回合）` };
        case 'block': case 'deflect': return { osh: 2 * (v / 100), text: `${entry.name} ${v}%（按 2 次受击）` };
        case 'thorns': return { osh: v / 100, text: `反震 ${v}%（按 1 击）` };
        case 'cover': return { osh: 0, text: `援护 ${v}%（转移伤害，不减少总量）` };
        case 'counter': return { osh: v / b.osh, text: `受击后反击 ${v} 点（无视减免）` };
        case 'assist': return { osh: v / b.osh, text: `每次友方攻击追加 ${v} 点` };
        case 'sure_hit': return { osh: 1 / r0 - 1, text: `必中：评级固定 1.0（对比期望 ${r0.toFixed(3)}）` };
        case 'dot_pct': {
            const turns = entry.turns ? entry.turns[lv] : 2;
            return { osh: (v / 100) * turns * ratio, text: `每回合 ${v}% 最大生命 ×${turns} 回合（共 ${v * turns}%）` };
        }
        case 'guard_shield': case 'guard_heal': {
            // 每场最多 3 次；单次对抗按 50% 胜率；附带状态按同元素档估值
            const buffMap = { str: 'fortify', agi: 'eva_up', con: 'block', int: 'deflect', per: 'resist_up' };
            const hook = buffMap[entry.attr];
            const be = LEXICON.find(e => e.hook === hook);
            let buffVal = 0;
            if (hook === 'eva_up') buffVal = 2 * (r0 - g(-v)) / r0;
            else if (hook === 'resist_up') buffVal = 2 * (resistChance(b.level, b.attrs.con, v) - resistChance(b.level, b.attrs.con, 0));
            else buffVal = 2 * (v / 100);
            const per = 1 + (v / 100) * ratio + buffVal;   // 挡下 1 击 + 护盾/回复 + 附带状态
            const expTriggers = 3 * 0.5;                    // 最多 3 次 × 约 50% 对抗胜率
            return { osh: expTriggers * per, text: `挡攻击+${entry.hook === 'guard_shield' ? '盾' : '回'}${v}%最大生命+增益（50%胜率 × 最多 3 次 ≈ ${expTriggers} 次）` };
        }
        case 'interrupt_action': {
            return { osh: 0.5 * (1 + v / b.osh), text: `50% 打断动作 + 罚伤 ${v}` };
        }
        case 'disrupt_attack': {
            return { osh: 0.5 * (0.5 + v / b.osh), text: `50% 对抗 × (50% 落空 + 罚伤 ${v})` };
        }
        case 'suppress_both': {
            return { osh: 0.5 * (0.75 + v / b.osh), text: `50% 压制动作/攻击 + 罚伤 ${v}` };
        }
        default: return { osh: 0, text: hook };
    }
}

function sectionLex() {
    printHeader('E. 词条估值（按词条等级 = 层级；单位 OSH = 同层标准一击的期望伤害）');
    const rows = [];
    for (const entry of LEXICON) {
        for (const lv of [entry.lvMin, entry.lvMax]) {
            const b = baseline(lv);
            const val = valueOf(entry, lv, b);
            rows.push({ name: entry.name, group: entry.groupName || entry.group, hook: entry.hook, lv, ...val, baseline: b });
        }
    }
    // 按 hook 取最高级（若 lvMax 比 lvMin 更有辨识度）
    const byHook = new Map();
    for (const r of rows) {
        const cur = byHook.get(r.hook);
        if (!cur || r.lv === LEXICON.find(e => e.hook === r.hook).lvMax) byHook.set(r.hook, r);
    }
    console.log('\n— 各 hook 在其最高等级（词条等级 = 层级）的估值 —');
    console.log(pad('词条(hook)', 26) + pad('例', 12) + pad('等级', 5) + padL('OSH', 8) + padL('占生命', 8) + '  说明');
    const sorted = [...byHook.values()].sort((a, b) => b.osh - a.osh);
    for (const r of sorted) {
        const b = baseline(r.lv);
        console.log(pad(`${r.name}(${r.hook})`.slice(0, 25), 26) + pad(r.name, 12) + pad(String(r.lv), 5)
            + padL(r.osh.toFixed(2), 8) + padL(((r.osh * b.osh) / b.hp * 100).toFixed(1) + '%', 8) + '  ' + r.text);
    }

    console.log('\n— 同一层级（神话 L6）里，3 级词缀 vs 6 级词缀 的落差 —');
    const cmp = [['flat_dmg', LEXICON_BY_ID.get('FLAT_DMG')], ['check_up', LEXICON_BY_ID.get('CHECKUP_STR')],
        ['hit_up', LEXICON_BY_ID.get('HIT_UP')], ['eva_up', LEXICON_BY_ID.get('EVA_UP')],
        ['armor_pen', LEXICON_BY_ID.get('ARMOR_PEN')], ['true_dmg', LEXICON_BY_ID.get('TRUE_DMG')],
        ['dot_pct', LEXICON_BY_ID.get('SHIHAI_STR')], ['counter', LEXICON_BY_ID.get('COUNTER')]];
    const b6 = baseline(6);
    for (const [hook, e] of cmp) {
        const lo = Math.max(e.lvMin, 3), hi = e.lvMax;
        const a = valueOf(e, lo, b6), c = valueOf(e, hi, b6);
        console.log(`  ${pad(e.name, 8)} Lv${lo}=${a.osh.toFixed(2)} OSH  Lv${hi}=${c.osh.toFixed(2)} OSH  倍差 ${(c.osh / Math.max(0.001, a.osh)).toFixed(1)}x`);
    }

    console.log('\n— 6 级词缀里，同一层（神话）的强弱排序（OSH） —');
    const lv6 = LEXICON.filter(e => e.lvMax === 6).map(e => ({ e, ...valueOf(e, 6, b6) }))
        .filter(x => ['interrupt_action', 'disrupt_attack', 'suppress_both', 'dot_pct', 'guard_shield', 'guard_heal',
            'flat_dmg', 'true_dmg', 'armor_pen', 'check_up', 'check_down', 'hit_up', 'hit_down', 'eva_up', 'eva_down',
            'init_up', 'resist_up', 'resist_down', 'sure_hit', 'counter', 'assist', 'thorns', 'fortify', 'cover'].includes(x.e.hook));
    const uniq = new Map();
    for (const x of lv6) if (!uniq.has(x.e.hook)) uniq.set(x.e.hook, x);
    [...uniq.values()].sort((a, b) => b.osh - a.osh).forEach((x, i) => {
        console.log(`${String(i + 1).padStart(2)}. ${pad(x.e.name, 10)} ${pad(x.e.hook, 17)} ${x.osh.toFixed(2).padStart(6)} OSH  ${x.text}`);
    });
}

/* ---------------- F. 引擎机制核对（影响平衡的实现口径） ---------------- */
function sectionMech() {
    printHeader('F. 引擎机制核对（对照卡内《战斗协议》与词条表）');
    const u = (id, side, lex = [], o = {}) => Object.assign({
        id, name: id, side, level: 6,
        attrs: { str: 10, agi: 10, con: 10, int: 10, spi: 10 },
        hp: { max: 100000 }, mp: { max: 100000 }, sp: { max: 100000 }, atk: 100, def: 0, hit: 0, eva: 0, lex,
    }, o);
    function oneAttack(allyLex, enemyLex, card = {}, n = 200) {
        let dmg = 0, hits = 0, miss = 0, statusGiven = 0;
        for (let i = 0; i < n; i++) {
            const st = C.createBattle({ seed: 'mech' + i, allies: [u('A', 'ally', allyLex)], enemies: [u('B', 'enemy', enemyLex)] });
            const a = C.findFighter(st, 'A'), b = C.findFighter(st, 'B');
            st.activeId = a.id; st.order = [a, b]; st.turnIndex = 0;
            const before = b.hp.cur;
            C.playCard(st, a, { name: '斩', kind: 'atk', power: 300, pct: 1, target: 'enemy', ...card }, [b.id]);
            dmg += before - b.hp.cur;
            const hit = st.events.find(e => e.kind === 'hit'); if (hit) hits++; else miss++;
            if (b.status.length) statusGiven++;
        }
        return { avg: dmg / n, hitRate: hits / n, statusRate: statusGiven / n };
    }
    // F1 武器上的蚀海
    const wDot = oneAttack([{ id: 'SHIHAI_STR', lv: 4 }], [], {});
    const cDot = oneAttack([], [], { lex: [{ id: 'SHIHAI_STR', lv: 4 }] });
    console.log(`F1 蚀海（4级）挂武器 lex：状态施加率 ${pct(wDot.statusRate, 0)} ｜ 挂攻击牌 lex：${pct(cDot.statusRate, 0)}  → 武器侧${wDot.statusRate > 0 ? '生效' : '完全无效（引擎只读 card.lex）'}`);

    // F2 攻击牌上的负面状态是否受「命中」约束
    let missDebuffApplied = 0, missTotal = 0;
    for (let i = 0; i < 300; i++) {
        const st = C.createBattle({ seed: 'mechd' + i, allies: [u('A', 'ally', [], { hit: -100 })], enemies: [u('B', 'enemy', [], { attrs: { str: 10, agi: 10, con: 0, int: 10, spi: 10 } })] });
        const a = C.findFighter(st, 'A'), b = C.findFighter(st, 'B');
        st.activeId = a.id; st.order = [a, b]; st.turnIndex = 0;
        C.playCard(st, a, { name: '斩', kind: 'atk', power: 300, pct: 1, target: 'enemy', lex: [{ id: 'HIT_DOWN', lv: 4 }] }, [b.id]);
        if (st.events.some(e => e.kind === 'miss')) { missTotal++; if (b.status.some(s => s.lexId === 'HIT_DOWN')) missDebuffApplied++; }
    }
    console.log(`F2 攻击牌附带的负面状态（命中-）在攻击失手时：失手 ${missTotal} 次，其中仍被挂上状态 ${missDebuffApplied} 次（${pct(missDebuffApplied / Math.max(1, missTotal), 0)}） → ${missDebuffApplied ? '未受命中约束（先结算状态再判定攻击）' : '受命中约束'}`);

    // F3 命中/闪避 多来源叠层 vs 卡内取最高
    const h0 = oneAttack([], [], {}, 300);
    const h1 = oneAttack([{ id: 'HIT_UP', lv: 6 }], [], {}, 300);
    const h2 = oneAttack([{ id: 'HIT_UP', lv: 6 }, { id: 'HIT_UP', lv: 6 }], [], {}, 300);
    console.log(`F3 命中叠加：无词条均值 ${h0.avg.toFixed(0)}；1 条 6 级命中+ ${h1.avg.toFixed(0)}；两条同名（引擎允许 lex 里重复）${h2.avg.toFixed(0)} → ${h2.avg > h1.avg * 1.15 ? '引擎可叠加（卡内协议：多来源取最高、不叠加）' : '未叠加'}`);

    // F4 命中/闪避 装备与饰品基础检定
    console.log('F4 快照映射：heroFighter 把 hero.equipCheck（饰品基础检定 + CHECKUP 词条合计）写进 f.hit → 命中骰直接吃五维检定加成；同时 equipLex 里的 CHECKUP 又进 attrBonus → 同一词条可能双算');

    // F5 穿甲/减免/属性减免
    const b6 = baseline(6);
    const cCard = { name: '斩', kind: 'atk', power: 100, pct: 1, attr: 'str' };
    const probe = (card, attrs) => {
        let dealt = 0;
        for (let i = 0; i < 400; i++) {
            const st = C.createBattle({ seed: 'res' + i, allies: [u('A', 'ally', [], { attrs: { str: 10, agi: 10, con: 10, int: 10, spi: 10 }, atk: 0 })], enemies: [u('B', 'enemy', [], { attrs, hp: { max: 1e9 } })] });
            const a = C.findFighter(st, 'A'), b = C.findFighter(st, 'B');
            st.activeId = a.id; st.order = [a, b]; st.turnIndex = 0;
            const before = b.hp.cur;
            C.playCard(st, a, { ...cCard, ...card }, [b.id]);
            dealt += before - b.hp.cur;
        }
        return dealt / 400;
    };
    const pBase = probe({ dmgType: '物理' }, { str: 10, agi: 10, con: 10, int: 10, spi: 10 });
    const pTank = probe({ dmgType: '物理' }, { str: 200, agi: 200, con: 200, int: 200, spi: 200 });
    const pCon = probe({ dmgType: '物理' }, { str: 10, agi: 10, con: 200, int: 10, spi: 10 });
    const pSpTank = probe({ dmgType: '精神', attr: 'spi' }, { str: 10, agi: 10, con: 10, int: 10, spi: 200 });
    const pSpBase = probe({ dmgType: '精神', attr: 'spi' }, { str: 10, agi: 10, con: 10, int: 10, spi: 10 });
    const pNone = probe({}, { str: 200, agi: 200, con: 200, int: 200, spi: 200 });
    console.log(`F5 属性减免：物理 · 五维 10 单发 ${pBase.toFixed(1)}；体质 200 ${pCon.toFixed(1)}（减伤 ${pct(1 - pCon / pBase, 1)}）；五维 200 ${pTank.toFixed(1)}（减伤 ${pct(1 - pTank / pBase, 1)}）— 卡内协议物理 = (终体+终力+终敏)×0.25%，引擎只读 体质×0.25%`);
    console.log(`   精神伤害 · 精神 10 单发 ${pSpBase.toFixed(1)}；精神 200 ${pSpTank.toFixed(1)}（减伤 ${pct(1 - pSpTank / pSpBase, 1)}；协议 精神×0.8% = 160%→封顶，引擎 0.8%？）｜不写 dmgType：五维 200 ${pNone.toFixed(1)}（无减免，与物理 ${pBase.toFixed(1)} 同）`);

    // F6 多段百分比
    let mix = 0;
    for (let i = 0; i < 300; i++) {
        const st = C.createBattle({ seed: 'multi' + i, allies: [u('A', 'ally')], enemies: [u('B', 'enemy', [], { hp: { max: 1e9 } })] });
        const a = C.findFighter(st, 'A'), b = C.findFighter(st, 'B');
        st.activeId = a.id; st.order = [a, b]; st.turnIndex = 0;
        const before = b.hp.cur;
        C.playCard(st, a, { name: '连击', kind: 'atk', power: 300, target: 'enemy', effectText: '［100%物理伤害］［50%物理伤害］' }, [b.id]);
        mix += before - b.hp.cur;
    }
    console.log(`F6 混合多段「100% + 50%」：引擎按 max(pct)×hits 结算 = 100%×2 段（合计 200%），而非 100%+50%=150%（单发均值 ${(mix / 300).toFixed(0)}）`);
}

/* ---------------- G. 边界与压力 ---------------- */
function sectionStress() {
    printHeader('G. 数值边界 / 压力测试（伤害 99、999,999,999、0 属性、超高防御）');
    const mk = (id, side, o = {}) => Object.assign({
        id, name: id, side, level: 12, attrs: { str: 8, agi: 8, con: 8, int: 8, spi: 8 },
        hp: { max: 5000 }, mp: { max: 1000 }, sp: { max: 1000 }, atk: 100, def: 100, hit: 0, eva: 0, lex: [], skills: [],
    }, o);
    const cases = [
        ['伤害 99', { power: 99 }],
        ['伤害 999,999,999', { power: 999999999 }],
        ['真实伤害 6 级 ×10 叠', { power: 300, lex: Array.from({ length: 10 }, () => ({ id: 'TRUE_DMG', lv: 6 })) }],
    ];
    for (const [label, card] of cases) {
        let err = null, res = '';
        try {
            const st = C.createBattle({ seed: 'stress-' + label, allies: [mk('A', 'ally')], enemies: [mk('B', 'enemy', { def: 0, hp: { max: 1e12 } })] });
            const a = C.findFighter(st, 'A'), b = C.findFighter(st, 'B');
            st.activeId = a.id; st.order = [a, b]; st.turnIndex = 0;
            const r = C.playCard(st, a, { name: '测试', kind: 'atk', pct: 1, target: 'enemy', ...card }, [b.id]);
            const hit = st.events.find(e => e.kind === 'hit');
            res = `ok=${r.ok} 伤害=${hit ? Math.abs(hit.value) : 'miss'} HP=${b.hp.cur}`;
        } catch (e) { err = e && e.message; }
        console.log(`${pad(label, 22)} ${err ? '抛错: ' + err : res}`);
    }
    // 超高防御：def/(def+2000) 无上限
    for (const def of [2000, 20000, 2e6, 2e9]) {
        console.log(`${pad('防御 ' + def, 22)} 减免率=${pct(N.armorReduceRate(def), 2)}`);
    }
    // 0 属性单位 + 普攻
    try {
        const st = C.createBattle({ seed: 'zero', allies: [mk('A', 'ally', { attrs: {}, no: 1 })], enemies: [mk('B', 'enemy', { attrs: {} })] });
        C.runAuto(st, 200);
        console.log(`零属性对局：over=${st.over} outcome=${st.outcome} round=${st.round}`);
    } catch (e) { console.log('零属性对局抛错: ' + e.message); }
}

/* ---------------- H. 词条实战 A/B（同层合法镜像对局） ---------------- */
function sectionAffix() {
    printHeader('H. 词条实战 A/B：同层标准角色镜像（各 1 普攻技，100% 自动）');
    const placement = {
        'attack-card': ['dot_pct', 'check_down', 'hit_down', 'eva_down', 'resist_down'],
        'attacker-lex': ['flat_dmg', 'true_dmg', 'ignore_shield', 'armor_pen', 'hit_up', 'eva_up', 'init_up', 'resist_up', 'sure_hit', 'check_up'],
        'defender-lex': ['guard_shield', 'guard_heal', 'interrupt_action', 'disrupt_attack', 'suppress_both', 'thorns', 'counter'],
        // 动作技（回复/护盾/格挡/坚固）不放进本对局：AI 动作槽会随机在「防御」与技能间二选一，
        // 加入动作技反而稀释每回合 50% 据守，比较会失真；它们看 E 表估值。
    };
    const placeOf = (hook) => Object.keys(placement).find(k => placement[k].includes(hook));
    const q = Number(args.q || 6);
    const lv = q * 4;
    const n = Math.min(N_ITER, 160);
    // 基线
    const base = duelStats('affix-base' + q,
        () => [cardUnit('A', 'ally', lv, {})],
        () => [cardUnit('B', 'enemy', lv, {})], n);
    const baseMargin = base.winRate;
    console.log(`层级：Lv${lv} / ${N.QUALITIES[q - 1]}（N=${n}/组）｜基线镜像：攻击方胜率 ${pct(base.winRate, 0)}，均 ${f1(base.rounds)} 回合`);
    console.log(`\n${pad('词条', 12)}${pad('hook', 18)}${pad('位', 12)}${pad('Lv', 4)}${pad('攻方胜率', 10)}${padL('回合', 7)}${padL('相对基线', 10)}${padL('等效净值', 10)}  说明`);
    const rows = [];
    // 每个 hook 取一个代表（属性类取第一个元素，如 STR/AGI）；max 级
    const seenHook = new Set();
    for (const e of LEXICON) {
        if (seenHook.has(e.hook)) continue;
        const where = placeOf(e.hook);
        if (!where) continue;
        if (e.lvMin > q) continue;          // 该层级的品质装不下这条词缀
        seenHook.add(e.hook);
        const alv = Math.min(e.lvMax, Math.max(e.lvMin, q));
        if (alv < e.lvMin) continue;
        const lex = [{ id: e.id, lv: alv }];
        let allyFn, enemyFn;
        const mkA = (extra = {}) => cardUnit('A', 'ally', lv, extra);
        const mkB = (extra = {}) => cardUnit('B', 'enemy', lv, extra);
        if (where === 'attack-card') {
            allyFn = () => [mkA({ skillLex: lex })];
            enemyFn = () => [mkB()];
        } else if (where === 'attacker-lex') {
            allyFn = () => [mkA({ lex })];
            enemyFn = () => [mkB()];
        } else if (where === 'defender-lex') {
            allyFn = () => [mkA()];
            enemyFn = () => [mkB({ lex })];
        } else { // action-skill 挂在攻击方（自己用）
            const act = { name: e.name, kind: 'act', quality: N.QUALITIES[q - 1], target: 'self', lex, cost: { mp: 0, sp: 0 } };
            allyFn = () => [mkA({ extraSkill: act })];
            enemyFn = () => [mkB()];
        }
        let s;
        try {
            s = duelStats(`affix-${e.hook}-${q}`, allyFn, enemyFn, n);
        } catch (err) {
            console.log(`${pad(e.name, 12)}${pad(e.hook, 18)} 抛错: ${err && err.message}`);
            continue;
        }
        const shift = s.winRate - base.winRate;
        rows.push({ name: e.name, hook: e.hook, where, lv: alv, s, shift });
    }
    rows.sort((a, b) => Math.abs(b.shift) - Math.abs(a.shift));
    for (const r of rows) {
        console.log(pad(r.name, 12) + pad(r.hook, 18) + pad(r.where, 12) + pad(String(r.lv), 4)
            + pad(pct(r.s.winRate, 0), 10) + padL(f1(r.s.rounds), 7)
            + padL((r.shift >= 0 ? '+' : '') + pct(r.shift, 0), 10)
            + padL((r.s.winRate / Math.max(0.001, base.winRate)).toFixed(2) + 'x', 10)
            + `  ${r.where === 'defender-lex' ? '（词条在守方，胜率越低越强）' : ''}`);
    }
    console.log(`\n双方每回合都会自动用「防御」牌（据守：减伤 50% 直到自己下次行动）→ 本表所有对局伤害都已减半。`);
    console.log('注：攻方/守方都是同层合法角色（正常天赋、同品质中位装备、1 个普攻技），N 场全自动。攻击/守备词缀分别挂 攻方 lex / 攻击牌 / 守方 lex。强词条胜率会顶到 100% 饱和，排序会低估真实差距（看 E 表估值）。');
}

/* ---------------- I. 层级基准总表（报告用） ---------------- */
function sectionBase() {
    printHeader('I. 层级基准总表（卡内公式 · 正常天赋 · 同品质中位装备/技能）');
    console.log(pad('品质/等级', 12) + padL('五维均', 6) + padL('HP', 7) + padL('MP', 7) + padL('SP', 8)
        + padL('武器攻', 7) + padL('防具防', 7) + padL('护甲减', 7) + padL('物抗', 6) + padL('技威力', 7)
        + padL('技能耗', 7) + padL('MP够放', 7) + padL('基伤', 7) + padL('期望一击', 8) + padL('一击%血', 7) + padL('击杀需击', 8));
    for (let q = 1; q <= 6; q++) {
        const b = baseline(q);
        const w = mid(N.EQUIP_ATKDEF[q - 1]), d = mid(N.EQUIP_ATKDEF[q - 1]);
        const power = mid(N.POWER_RANGE[q - 1]), cost = mid(N.COST_RANGE[q - 1]);
        const hp = b.hp;
        const physRes = N.attrReduceRate('物理', { attrs: b.attrs });
        const mpMax = b.pools.mp;
        const casts = Math.floor(Math.max(mpMax, b.pools.sp) / Math.max(1, cost));
        const avgAttr = (ATTRS.reduce((s, k) => s + b.attrs[k], 0) / 5).toFixed(1);
        console.log(
            pad(`${N.QUALITIES[q - 1]}/Lv${b.level}`, 12) + padL(avgAttr, 6) + padL(f0(hp), 7) + padL(f0(mpMax), 7) + padL(f0(b.pools.sp), 8)
            + padL(f0(w), 7) + padL(f0(d), 7) + padL(pct(b.armorRate, 0), 7) + padL(pct(physRes, 1), 6) + padL(f0(power), 7)
            + padL(f0(cost), 7) + padL(String(casts), 7) + padL(f0(b.raw), 7) + padL(f0(b.osh), 8)
            + padL(pct(b.osh / hp, 1), 7) + padL((hp / b.osh).toFixed(1), 8)
        );
    }
    console.log('\n注：HP 含防具第二条基础（HP 中位，未计 MP/SP 三选一）；MP/SP 取「智力+精神 / 力量+敏捷」×50×乘数。「MP够放」= 资源池 ÷ 技能消耗中位。');
    console.log('  物抗按引擎口径 = 体质 ×0.25%（卡内协议为 (体+力+敏)×0.25%，引擎少算约 2/3）。');
}

/* ---------------- 入口 ---------------- */
if (SECTION === 'all' || SECTION === 'base') sectionBase();
if (SECTION === 'all' || SECTION === 'hit') sectionHit();
if (SECTION === 'all' || SECTION === 'tier') sectionTier();
if (SECTION === 'all' || SECTION === 'mirror') sectionMirror();
if (SECTION === 'all' || SECTION === 'lab') sectionLab();
if (SECTION === 'all' || SECTION === 'lex') sectionLex();
if (SECTION === 'all' || SECTION === 'mech') sectionMech();
if (SECTION === 'all' || SECTION === 'stress') sectionStress();
if (SECTION === 'all' || SECTION === 'affix') sectionAffix();
