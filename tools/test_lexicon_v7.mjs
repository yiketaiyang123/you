/**
 * test_lexicon_v7.mjs — 61 条词条在 v7 引擎里的结算保证
 *   node tools/test_lexicon_v7.mjs
 *
 * 从 test_lexicon_engine.mjs 迁来：旧的 lexicon_engine（结算补丁）+ combat-keeper
 * 随 v2.1 一起清空，词条保证改由 v7 引擎（src/combat-v7.js）承担。
 *
 * 验七件事：
 *   1. 61 条 × 最低级 / 最高级 都在真实结算路径里留下**可核对的数值**（不只「没崩」）
 *   2. 等级低于 lvMin 的词条引擎不认：不按 0 结算、不触发对抗、不挂状态
 *   3. 六类对抗词条的数值与判定（断江 / 乱星 / 镇天 / 蚀海 / 拒潮 / 汲川）
 *   4. 检定加值方向与点数（检定+ / 检定− / 先攻+）
 *   5. 伤害侧与生存侧点数（固定伤害 / 破甲 / 忽盾 / 真实伤害 / 回复 / 护盾 / 坚固 / 必中）
 *   6. 组合约束（同名不重复；镇天不与断江乱星；拒潮与汲川二选一）
 *   7. 精神归一：词条表写 per，引擎五维是 spi，两边必须认成同一个属性
 */
import C from '../src/combat-v7.js';
import { LEXICON, LEXICON_BY_ID, valueAt, usableAt, assertLexicon } from '../src/lexicon_data.js';
import { lexiconConflicts } from '../src/lexicon_pick.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }
function eq(a, b, m) { ok(a === b, m, { got: a, want: b }); }

/* ---------------------------------------------------------------- 工具 */

const ATTRS = ['str', 'agi', 'con', 'int', 'spi'];
const flat = (v) => { const o = {}; ATTRS.forEach(k => { o[k] = v; }); return o; };
/** 词条表用 per 表示精神；引擎五维是 spi。 */
const keyOf = (entry) => (entry.vs === 'per' ? 'spi' : (entry.vs || entry.attr));

function unit(id, side, o = {}) {
    return Object.assign({
        id, name: id, side, level: 6,
        attrs: flat(100),
        hp: { max: 100000 }, mp: { max: 100000 }, sp: { max: 100000 },
        atk: 100, def: 0, hit: 10, eva: 0, lex: [],
    }, o);
}
function active(st, actor) {
    st.activeId = actor.id;
    st.order = [actor].concat(C.allFighters(st, true).filter(x => x !== actor));
    st.turnIndex = 0;
    return actor;
}
const atkCard = (o = {}) => Object.assign({ name: '测试斩', kind: 'atk', power: 300, pct: 1, target: 'enemy' }, o);
const actCard = (o = {}) => Object.assign({ name: '测试术', kind: 'act', target: 'enemy' }, o);
const selfCard = (o = {}) => Object.assign({ name: '测试术', kind: 'act', target: 'self' }, o);

/** 词条装在哪一侧：决定场景怎么搭。 */
function placeOf(entry) {
    switch (entry.hook) {
        case 'guard_shield': case 'guard_heal':
        case 'disrupt_attack': case 'suppress_both': case 'interrupt_action':
        case 'block': case 'deflect': case 'thorns': case 'counter':
            return 'target';
        case 'cover': return 'enemyAlly';
        case 'assist': return 'ally';
        case 'heal': case 'shield':
            return 'self';
        case 'dot_pct': case 'check_down': case 'hit_down': case 'eva_down': case 'resist_down':
            return 'card';
        default: return 'actor';
    }
}

/**
 * 搭一场最小战斗并出一张牌。
 * @param {object} entry 词条
 * @param {number|null} lv 词条等级；null = 不装这条词条（基线）
 * @param {object} o { contest:'win'|'lose', tag, targetDef, targetEva, shield, used, act }
 *   seed 只跟词条 id 与 tag 走：**不带等级**，这样「带词条」与「基线」掷出同一颗骰子。
 */
function scene(entry, lv, o = {}) {
    const key = keyOf(entry);
    const place = o.place || placeOf(entry);
    const lex = lv == null ? [] : [{ id: entry.id, lv, ...(o.used != null ? { used: o.used } : {}) }];
    const aAttrs = flat(100);
    const bAttrs = flat(100);
    bAttrs.con = 1000;                       // 负面状态必过抵抗（tryResist）
    if (o.contest === 'win') { bAttrs[key] = 1000; aAttrs[key] = 0; }
    if (o.contest === 'lose') { bAttrs[key] = 0; aAttrs[key] = 1000; }

    const A = unit('A', 'ally', { attrs: aAttrs, def: 0 });
    const B = unit('B', 'enemy', { attrs: bAttrs, def: o.targetDef || 0, eva: o.targetEva || 0 });
    if (place === 'self') A.hp = { cur: 100, max: 1000 };
    if (place === 'actor') A.lex = lex.slice();
    if (place === 'target') B.lex = lex.slice();

    let card = atkCard();
    if (entry.hook === 'interrupt_action' || o.act) card = actCard();
    if (place === 'self') card = selfCard({ lex: lex.slice() });
    if (place === 'card') card = atkCard({ lex: lex.slice() });

    const allies = [A];
    const enemies = [B];
    if (place === 'ally') allies.push(unit('H', 'ally', { attrs: flat(100), lex: lex.slice() }));
    if (place === 'enemyAlly') enemies.push(unit('G', 'enemy', { attrs: flat(100), lex: lex.slice() }));

    const st = C.createBattle({
        seed: 'lex-' + entry.id + (o.tag || ''),
        allies, enemies,
    });
    const a = C.findFighter(st, 'A');
    const b = C.findFighter(st, 'B');
    if (o.shield) b.shield = o.shield;      // 回合开始的 tickStatus 会清掉预设护盾，所以开完战再给
    active(st, a);
    const r = C.playCard(st, a, card, card.target === 'self' ? [a.id] : [b.id]);
    return { st, a, b, r, card, key, place };
}

const evOf = (st, kind) => (st.events || []).find(e => e.kind === kind);
const hitOf = (st) => evOf(st, 'hit');

/** 伤害基数：与 damageBase 同口径（attr*10*层级系数 + 威力 + 攻击）。 */
function preArmorBase(a, hit, o = {}) {
    const attr = Number(a.attrs[o.attrKey || 'str']) || 0;
    const coef = [2, 2.8, 4, 8, 15, 35, 80][Math.max(0, Math.min(6, Math.ceil(a.level / 4) - 1))];
    return (attr * 10 * coef + (o.power != null ? o.power : 300) + a.atk)
        * (o.pct != null ? o.pct : 1) * hit.grade.rate;
}

/* ---------------------------------------------------------------- 0 */

ok(assertLexicon().length === 0, '61 条词条数据自检', assertLexicon());
eq(LEXICON.length, 61, '词条总数');
ok(LEXICON.every(e => usableAt(e, e.lvMin) && usableAt(e, e.lvMax)), '每条的最低级 / 最高级都可用');

/* ---------------------------------------------------------------- 1 */

for (const entry of LEXICON) {
    for (const lv of [entry.lvMin, entry.lvMax]) {
        const tag = `${entry.name} Lv${lv}`;
        let s = null;
        try {
            s = scene(entry, lv, { contest: 'win', targetDef: entry.hook === 'armor_pen' ? 2000 : 0 });
        } catch (e) {
            fail++;
            bad.push('词条崩溃：' + tag + ' → ' + (e && e.message || e));
            continue;
        }
        const v = valueAt(entry, lv);
        const { st, a, b, r } = s;
        const hit = hitOf(st);
        let good = false;
        let detail = null;
        switch (entry.hook) {
            case 'guard_shield': {
                const g = evOf(st, 'guard');
                good = !!(g && g.shield === Math.round(b.hp.max * v / 100) && !g.heal);
                detail = g;
                break;
            }
            case 'guard_heal': {
                const g = evOf(st, 'guard');
                good = !!(g && g.heal === Math.round(b.hp.max * v / 100) && !g.shield);
                detail = g;
                break;
            }
            case 'disrupt_attack': case 'suppress_both': case 'interrupt_action': {
                const i = evOf(st, 'interrupt');
                good = !!(i && Math.abs(i.value) === v);
                detail = i;
                break;
            }
            case 'dot_pct': {
                const s2 = (b.status || []).find(x => x.lexId === entry.id);
                good = !!(s2 && s2.dotPct === v && s2.turns === (entry.turns || {})[lv]);
                detail = s2;
                break;
            }
            case 'check_down': {
                const s2 = (b.status || []).find(x => x.lexId === entry.id);
                good = !!(s2 && s2.attr && s2.attr[s.key] === -v);
                detail = s2;
                break;
            }
            case 'hit_down': case 'eva_down': case 'resist_down': {
                const s2 = (b.status || []).find(x => x.lexId === entry.id);
                const field = entry.hook === 'hit_down' ? 'hit' : entry.hook === 'eva_down' ? 'eva' : 'resist';
                good = !!(s2 && s2.mods && s2.mods[field] === -v);
                detail = s2;
                break;
            }
            case 'check_up':
                good = C.attrBonus(a, s.key) === v;
                detail = C.attrBonus(a, s.key);
                break;
            case 'hit_up': good = C.statMods(a).hit === v; detail = C.statMods(a); break;
            case 'eva_up': good = C.statMods(a).eva === v; detail = C.statMods(a); break;
            case 'init_up': good = C.statMods(a).init === v; detail = C.statMods(a); break;
            case 'resist_up': good = C.statMods(a).resist === v; detail = C.statMods(a); break;
            case 'fortify': good = C.statMods(a).dmgIn === v; detail = C.statMods(a); break;
            case 'flat_dmg':
                good = !!hit && hit.parts.base === Math.round(preArmorBase(a, hit) + v);
                detail = hit && hit.parts;
                break;
            case 'true_dmg':
                good = !!hit && hit.parts.trueDmg === v
                    && hit.parts.base === Math.round(preArmorBase(a, hit) + v);
                detail = hit && hit.parts;
                break;
            case 'armor_pen': {
                if (!hit) { good = false; break; }
                const def2 = 2000 * (1 - v / 100);
                const rate2 = def2 / (def2 + C.DEF_K);
                good = hit.parts.base === Math.round(preArmorBase(a, hit) * (1 - rate2));
                detail = hit.parts;
                break;
            }
            case 'ignore_shield': {
                const s3 = scene(entry, lv, { contest: 'win', shield: 500 });
                const h2 = hitOf(s3.st);
                const base = scene(entry, null, { contest: 'win', shield: 500 });
                const h0 = hitOf(base.st);
                // 护盾按百分比被无视：Lv4 无视 40% → 还能吸收 300；Lv6 无视 100% → 0
                const wantWith = h2 ? Math.min(Math.round(500 * (1 - v / 100)), h2.parts.base) : -1;
                const wantBase = h0 ? Math.min(500, h0.parts.base) : -1;
                good = !!h2 && !!h0 && h2.parts.absorbed === wantWith && h0.parts.absorbed === wantBase
                    && h2.parts.base === h0.parts.base;
                detail = { with: h2 && h2.parts, without: h0 && h0.parts, wantWith, wantBase };
                break;
            }
            case 'heal': {
                const e2 = evOf(st, 'effect');
                good = !!(e2 && e2.heal === Math.round(a.hp.max * v / 100));
                detail = e2;
                break;
            }
            case 'shield': {
                const e2 = evOf(st, 'effect');
                good = !!(e2 && e2.shield === Math.round(a.hp.max * v / 100) && a.shield === e2.shield);
                detail = { e: e2, shield: a.shield };
                break;
            }
            case 'block': case 'deflect':
                good = !!hit && hit.parts.base === Math.round(preArmorBase(a, hit) * (1 - v / 100));
                detail = hit && hit.parts;
                break;
            case 'thorns': {
                const t = evOf(st, 'thorns');
                good = !!hit && !!t && Math.abs(t.value) === Math.max(1, Math.round(hit.parts.base * v / 100));
                detail = { hit: hit && hit.parts, thorns: t };
                break;
            }
            case 'counter': {
                const c = evOf(st, 'counter');
                good = !!c && Math.abs(c.value) === v;
                detail = c;
                break;
            }
            case 'assist': {
                const as = evOf(st, 'assist');
                good = !!as && Math.abs(as.value) === v;
                detail = as;
                break;
            }
            case 'cover': {
                const cv = evOf(st, 'cover');
                if (!hit || !cv) { good = false; break; }
                const covered = Math.abs(cv.value);
                good = covered === Math.round((hit.parts.base + covered) * v / 100);
                detail = { hit: hit.parts, cover: cv };
                break;
            }
            case 'sure_hit':
                good = !!hit && hit.word === '必中' && !evOf(st, 'miss');
                detail = hit;
                break;
            default:
                good = false;
                detail = '未覆盖的 hook：' + entry.hook;
        }
        ok(r && r.ok !== false, tag + ' 能出牌', r);
        ok(good, tag + ' 结算数值正确（' + entry.hook + '）', detail);
    }
}

/* ---------------------------------------------------------------- 2 */

for (const entry of LEXICON) {
    if (entry.lvMin <= 1) continue;
    const lv = entry.lvMin - 1;
    const tag = `${entry.name} Lv${lv}（低于最低级）`;
    ok(usableAt(entry, lv) === false, tag + ' 词条表判不可用');
    ok(valueAt(entry, lv) === null, tag + ' 该等级无取值');
    let s = null;
    try {
        s = scene(entry, lv, { contest: 'win', targetDef: entry.hook === 'armor_pen' ? 2000 : 0 });
    } catch (e) {
        fail++;
        bad.push('不可用等级崩溃：' + tag + ' → ' + (e && e.message || e));
        continue;
    }
    const { st, a, b } = s;
    const opt = { contest: 'win', targetDef: entry.hook === 'armor_pen' ? 2000 : 0 };
    // 引擎不认这条词条：单位上不带它、结算引用里也没有
    ok(!(a.lex || []).some(x => x.id === entry.id) && !(b.lex || []).some(x => x.id === entry.id),
        tag + ' 单位词条被丢弃', { a: a.lex, b: b.lex });
    ok(!C.lexRefs(a).some(x => x.entry.id === entry.id) && !C.lexRefs(b).some(x => x.entry.id === entry.id),
        tag + ' 不进入结算引用');
    // 不触发对抗、不挂状态、不改数值
    ok(!evOf(st, 'guard') && !evOf(st, 'interrupt'), tag + ' 不触发挡下 / 打断', st.events.slice(-3));
    ok(!(b.status || []).some(x => x.lexId === entry.id) && !(a.status || []).some(x => x.lexId === entry.id),
        tag + ' 不挂状态', { a: a.status, b: b.status });
    const base = scene(entry, null, opt);
    const h1 = hitOf(st), h0 = hitOf(base.st);
    if (h1 && h0) {
        ok(h1.parts.base === h0.parts.base && h1.parts.trueDmg === h0.parts.trueDmg
            && h1.parts.absorbed === h0.parts.absorbed,
            tag + ' 与不带词条的基线一致', { with: h1.parts, base: h0.parts });
    }
}

/* ---------------------------------------------------------------- 3 */

{
    // 断江：动作被打断 + 罚伤 500（Lv4）
    const e = LEXICON_BY_ID.get('DUANJIANG_STR');
    const s = scene(e, 4, { contest: 'win' });
    const i = evOf(s.st, 'interrupt');
    ok(!!i && i.word === '动作被打断', '断江 Lv4 打断动作', i);
    eq(i && Math.abs(i.value), 500, '断江 Lv4 罚伤 500');
    ok(!hitOf(s.st), '被打断的动作不出手', s.st.events.slice(-3));

    // 对抗失败：不打断、不罚伤
    const lose = scene(e, 4, { contest: 'lose' });
    ok(!evOf(lose.st, 'interrupt'), '对抗失败不打断', lose.st.events.slice(-3));
    eq(lose.a.hp.cur, lose.a.hp.max, '对抗失败不罚伤');
}
{
    // 乱星：罚伤 2000（Lv6）+ 50% 落空
    const e = LEXICON_BY_ID.get('LUANXING_AGI');
    const s = scene(e, 6, { contest: 'win' });
    const i = evOf(s.st, 'interrupt');
    eq(i && Math.abs(i.value), 2000, '乱星 Lv6 罚伤 2000');
    // 50% 落空：换 seed 必须两种结果都出现
    const words = new Set();
    for (let n = 0; n < 40; n++) {
        const t = scene(e, 6, { contest: 'win', tag: '#' + n });
        const it = evOf(t.st, 'interrupt');
        if (it) words.add(it.word);
    }
    ok(words.has('攻击落空') && words.has('干扰'), '乱星 50% 落空（两种结果都出现）', [...words]);
}
{
    // 镇天：Lv5 = 1200，攻击与动作都拦
    const e = LEXICON_BY_ID.get('ZHENTIAN_INT');
    const s1 = scene(e, 5, { contest: 'win' });
    eq(evOf(s1.st, 'interrupt') && Math.abs(evOf(s1.st, 'interrupt').value), 1200, '镇天 Lv5 罚伤 1200（拦攻击）');
    const s2 = scene(e, 5, { contest: 'win', act: true, tag: '-act' });
    const it = evOf(s2.st, 'interrupt');
    ok(!!it && it.word === '动作被打断' && Math.abs(it.value) === 1200, '镇天 Lv5 也拦动作', it);
    ok(!hitOf(s2.st), '被镇天拦下的动作不出手', s2.st.events.slice(-3));
}
{
    // 蚀海：Lv4 每回合 7%，持续 3 回合
    const e = LEXICON_BY_ID.get('SHIHAI_STR');
    const s = scene(e, 4, { contest: 'win' });
    const st = (s.b.status || []).find(x => x.lexId === 'SHIHAI_STR');
    ok(!!st, '蚀海 Lv4 挂上持续伤害', s.b.status);
    eq(st && st.dotPct, 7, '蚀海 Lv4 每回合 7%');
    eq(st && st.turns, 3, '蚀海 Lv4 持续 3 回合');
}
{
    // 拒潮：护盾 35%（Lv5）/ 50%（Lv6）；附偏斜；每场最多 3 次
    const e = LEXICON_BY_ID.get('JUCHAO_INT');
    const s5 = scene(e, 5, { contest: 'win' });
    const g5 = evOf(s5.st, 'guard');
    eq(g5 && g5.shield, Math.round(s5.b.hp.max * 35 / 100), '拒潮 Lv5 护盾 35%');
    ok((s5.b.status || []).some(x => x.lexId === 'DEFLECT'), '智力拒潮附带偏斜', s5.b.status);
    const s6 = scene(e, 6, { contest: 'win' });
    const g6 = evOf(s6.st, 'guard');
    eq(g6 && g6.shield, Math.round(s6.b.hp.max * 50 / 100), '拒潮 Lv6 护盾 50%');
    const used = scene(e, 5, { contest: 'win', used: 3 });
    ok(!evOf(used.st, 'guard'), '拒潮触发满 3 次后不再挡下', used.st.events.slice(-3));
}
{
    // 汲川：回复 28%（Lv5），不产生护盾，附抵抗+
    const e = LEXICON_BY_ID.get('JICHUAN_PER');
    const s = scene(e, 5, { contest: 'win' });
    const g = evOf(s.st, 'guard');
    eq(g && g.heal, Math.round(s.b.hp.max * 28 / 100), '汲川 Lv5 回复 28%');
    eq(g && g.shield, 0, '汲川不产生护盾');
    ok((s.b.status || []).some(x => x.lexId === 'RESIST_UP'), '精神汲川附带抵抗+', s.b.status);
}

/* ---------------------------------------------------------------- 4 */

{
    const up = C.createFighter({ id: 'u', name: 'u', side: 'ally', attrs: flat(10), lex: [{ id: 'CHECKUP_STR', lv: 4 }] });
    eq(C.attrBonus(up, 'str'), 7, '力量检定+ Lv4 = +7');
    const down = C.createFighter({ id: 'd', name: 'd', side: 'ally', attrs: flat(10), lex: [{ id: 'CHECKDOWN_STR', lv: 4 }] });
    eq(C.attrBonus(down, 'str'), -7, '力量检定− Lv4 = −7');
    const init = C.createFighter({ id: 'i', name: 'i', side: 'ally', attrs: flat(10), lex: [{ id: 'INIT_UP', lv: 6 }] });
    eq(C.statMods(init).init, 14, '先攻+ Lv6 = +14');
    const exact = C.createFighter({ id: 'e', name: 'e', side: 'ally', attrs: flat(10),
        lex: [{ id: 'CHECKUP_STR', lv: 3, value: 6 }, { id: 'INIT_UP', lv: 3, value: 4 }] });
    eq(C.attrBonus(exact, 'str'), 6, '绝对属性值按写出的 6 结算，不按 3 级查表成 5');
    eq(C.statMods(exact).init, 4, '绝对先攻值按写出的 4 结算');
}

/* ---------------------------------------------------------------- 5 */

{
    const e = LEXICON_BY_ID.get('FLAT_DMG');
    const s = scene(e, 6, {});
    const h = hitOf(s.st);
    const base = scene(e, null, {});
    const h0 = hitOf(base.st);
    eq(h && h0 && h.parts.base - h0.parts.base, 750, '额外固定伤害 Lv6 = 750（同 seed 差值）');
}
{
    const e = LEXICON_BY_ID.get('ARMOR_PEN');
    const s = scene(e, 5, { targetDef: 2000 });
    const h = hitOf(s.st);
    const def2 = 2000 * 0.65;
    eq(h && h.parts.base, Math.round(preArmorBase(s.a, h) * (1 - def2 / (def2 + C.DEF_K))), '破甲 Lv5 = 35%');
}
{
    const e = LEXICON_BY_ID.get('IGNORE_SHIELD');
    const s = scene(e, 6, { shield: 800 });
    const h = hitOf(s.st);
    eq(h && h.parts.absorbed, 0, '忽盾 Lv6 = 100%：护盾吸收 0');
    eq(s.b.hp.cur, s.b.hp.max - h.parts.base, '忽盾后生命按全额扣');
}
{
    const e = LEXICON_BY_ID.get('TRUE_DMG');
    const s = scene(e, 4, {});
    eq(hitOf(s.st) && hitOf(s.st).parts.trueDmg, 80, '真实伤害 Lv4 = 80');
}
{
    const e = LEXICON_BY_ID.get('HEAL');
    const s = scene(e, 3, {});
    eq(evOf(s.st, 'effect') && evOf(s.st, 'effect').heal, 200, '回复 Lv3 = 20%（1000 上限 → 200）');
}
{
    const e = LEXICON_BY_ID.get('SHIELD');
    const s = scene(e, 6, {});
    eq(s.a.shield, 620, '护盾 Lv6 = 62%（1000 上限 → 620）');
}
{
    const e = LEXICON_BY_ID.get('FORTIFY');
    // 坚固是「自己挨打少挨」：装在目标身上才看得出减伤
    const s = scene(e, 5, { place: 'target' });
    const base = scene(e, null, { place: 'target' });
    const h = hitOf(s.st), h0 = hitOf(base.st);
    eq(C.statMods(s.b).dmgIn, 17, '坚固 Lv5 = 17%');
    ok(!!h && !!h0 && Math.abs(h.parts.base / h0.parts.base - 0.83) < 0.01, '坚固 Lv5 真的减伤 17%',
        { with: h && h.parts.base, base: h0 && h0.parts.base });
}
{
    const e = LEXICON_BY_ID.get('SURE_HIT');
    const s = scene(e, 6, { targetEva: 999 });
    const h = hitOf(s.st);
    ok(!!h && h.word === '必中' && !evOf(s.st, 'miss'), '绝对命中跨过高闪避', s.st.events.slice(-2));
}

/* ---------------------------------------------------------------- 6 */

{
    const a = lexiconConflicts(['ZHENTIAN_STR', 'DUANJIANG_STR']);
    ok(a.some(x => x.includes('镇天') || x.includes('断江')), '镇天 + 断江 报冲突', a);
    const b = lexiconConflicts(['JUCHAO_STR', 'JICHUAN_STR']);
    ok(b.some(x => x.includes('拒潮') || x.includes('汲川')), '拒潮 + 汲川 报冲突', b);
    const c = lexiconConflicts(['FLAT_DMG', 'FLAT_DMG']);
    ok(c.some(x => x.includes('同名')), '同名词条报重复', c);
    const d = lexiconConflicts(['DUANJIANG_STR', 'LUANXING_STR']);
    ok(d.length === 0, '断江 + 乱星 可以共存', d);
}

/* ---------------------------------------------------------------- 7 */

{
    // 词条表写 per，引擎五维是 spi：必须认成同一个属性
    const f = C.createFighter({ id: 'p', name: 'p', side: 'ally', attrs: { per: 30 } });
    eq(f.attrs.spi, 30, 'normAttrs 接受 per 写法');
    const g = C.createFighter({ id: 'q', name: 'q', side: 'ally', attrs: flat(10), lex: [{ id: 'CHECKUP_PER', lv: 4 }] });
    eq(C.attrBonus(g, 'spi'), 7, '精神检定+ 作用在 spi 上');
    const e = LEXICON_BY_ID.get('DUANJIANG_PER');
    const s = scene(e, 4, { contest: 'win' });
    ok(!!evOf(s.st, 'interrupt'), '精神断江按 spi 对抗（占优必打断）', s.st.events.slice(-3));
    const lose = scene(e, 4, { contest: 'lose' });
    ok(!evOf(lose.st, 'interrupt'), '精神断江按 spi 对抗（劣势不打断）', lose.st.events.slice(-3));
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
if (fail) { bad.slice(0, 40).forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 61 条词条在 v7 引擎里全部可结算（最低级 / 最高级），不可用等级不结算');
