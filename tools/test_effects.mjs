/**
 * 战斗词条与特效测试（Node 18+）
 *   node tools/test_effects.mjs
 *
 * 验七件事（都是「面板上写了、战斗里到底算不算」）：
 *   1. mods 叠加规则：命中/闪避取最高，伤害百分比相加，敌方负向词条归位
 *   2. 装备词条进入战斗（item-keeper.derive → equipMods）
 *   3. 命中修正真的改变 d20 检定总值
 *   4. 伤害百分比与固伤真的改变伤害
 *   5. 护盾先于生命值被扣
 *   6. 命中特效：护盾/持续伤害/控制/减命中，以及状态递减与到期
 *   7. 旧存档补齐字段（没有 shield/status/mods 也不会崩）
 */
import Combat from '../src/combat-keeper.js';
import ItemKeeper from '../src/item-keeper.js';
import { normalizeBattle } from '../core/combat_link.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

/** 固定 d20 的骰子（其余随机也固定，保证可复现）。 */
const fixedRng = (v) => ({ d20: () => v, next: () => 0.5 });

const fakeSt = () => ({
    round: 1, beat: 1, beatInRound: 1,
    lines: [], log: [], events: [],
    allies: [], enemies: [], over: false,
});

const mk = (o) => Combat.createFighter({
    name: '甲', level: 4, attrs: { str: 10, agi: 10, con: 10, int: 10, spi: 10 },
    atk: 0, def: 0, hit: 0, eva: 0,
    hp: { cur: 1000, max: 1000 }, mp: { cur: 500, max: 500 }, sp: { cur: 500, max: 500 },
    ...o,
});

/* ---------------------------------------------------------------- 1 */
group('[1] mods 叠加规则');
{
    const a = Combat.aggMods([
        { k: 'check.hit', v: 2 },
        { k: 'check.hit', v: 5 },        // 取最高 → 5
        { k: 'check.eva', v: 1 },
        { k: 'check.eva', v: 3 },        // 取最高 → 3
        { k: 'pct.dmgOut', v: 10 },
        { k: 'pct.dmgOut', v: 5 },       // 相加 → 15
        { k: 'flat.add', v: 20 },
        { k: 'check.hit', v: -1, scope: 'enemy' },   // 敌方命中 -1
    ]);
    eq(a.hit, 5, '命中多来源取最高（2 与 5 → 5）');
    eq(a.eva, 3, '闪避多来源取最高');
    eq(a.dmgOut, 15, '伤害百分比相加');
    eq(a.flatAdd, 20, '固伤相加');
    eq(a.foeHit, -1, 'scope:enemy 的命中负向词条单独归位');
    eq(Combat.aggMods([]).hit, 0, '空数组不报错，全部为 0');
}

/* ---------------------------------------------------------------- 2 */
group('[2] 装备词条进入战斗');
{
    const snap = ItemKeeper.derive({
        主角: {
            等级: 1, 生命层级: '第一层级/普通', 属性: { 力量: 5, 敏捷: 6, 体质: 6, 智力: 6, 精神: 5 },
            生命值: { 当前: 600, 上限: { _基础: 600, 额外: 0 } },
            法力值: { 当前: 500, 上限: { _基础: 500, 额外: 0 } },
            体力值: { 当前: 500, 上限: { _基础: 500, 额外: 0 } },
            背包: {},
            装备: {
                月影戒指: { 品质: '稀有', 类型: '饰品', 标签: ['戒指', '检定: 2'], 效果: {}, 描述: '' },
            },
            技能: {},
        },
    }, {
        'equip:月影戒指': {
            name: '月影戒指', slot: 'trinket', quality: '稀有',
            base: { check: 2 },
            mods: [{ k: 'check.hit', v: 2 }, { k: 'pct.dmgOut', v: 10 }],
            effects: [],
        },
    });
    const mods = snap.equipMods || [];
    eq(mods.length, 2, 'derive 汇总了已装备物品的词条');
    const agg = Combat.aggMods(mods);
    eq(agg.hit, 2, '命中词条进战斗');
    eq(agg.dmgOut, 10, '伤害百分比进战斗');
    eq(snap.equipCheck, 2, '检定加值仍按旧口径汇总（不变）');
}

/* ---------------------------------------------------------------- 3 */
group('[3] 命中修正改变检定总值');
{
    const atk = mk({ name: '攻' });
    const dfd = mk({ name: '守', eva: 0 });
    const plain = Combat.strike(atk, dfd, { power: 0, dmgType: { 物理: 1 } }, fixedRng(10));
    // 攻方 +5 命中
    atk.mods = [{ k: 'check.hit', v: 5 }];
    const buffed = Combat.strike(atk, dfd, { power: 0, dmgType: { 物理: 1 } }, fixedRng(10));
    eq(buffed.total - plain.total, 5, '攻方命中 +5 → 检定总值 +5');
    // 守方「敌方命中 -3」
    dfd.mods = [{ k: 'check.hit', v: -3, scope: 'enemy' }];
    const debuffed = Combat.strike(atk, dfd, { power: 0, dmgType: { 物理: 1 } }, fixedRng(10));
    eq(debuffed.total - buffed.total, -3, '守方「敌方命中 -3」→ 攻方总值 -3');
}

/* ---------------------------------------------------------------- 4 */
group('[4] 伤害百分比与固伤');
{
    const atk = mk({ name: '攻' });
    const dfd = mk({ name: '守' });
    const card = { power: 100, dmgType: { 物理: 1 } };
    const base = Combat.strike(atk, dfd, card, fixedRng(15)).dmg;
    atk.mods = [{ k: 'pct.dmgOut', v: 50 }];
    const plus50 = Combat.strike(atk, dfd, card, fixedRng(15)).dmg;
    near(plus50 / base, 1.5, 0.03, '+50% 伤害增幅 → 伤害 ×1.5');
    atk.mods = [{ k: 'flat.add', v: 200 }];
    const flat = Combat.strike(atk, dfd, card, fixedRng(15)).dmg;
    // 固伤属于「伤害构成」，与基础伤害一起过减免与抗性（卡里 §6.3 的顺序），
    // 所以实际增量 = 200 ×（1 − 物理抗性），不是整整 200。
    const gain = flat - base;
    ok(gain > 150 && gain <= 200, '固伤 +200 计入伤害构成（随后一起过抗性）', { gain });
    atk.mods = [];
    dfd.mods = [{ k: 'pct.dmgIn', v: 20 }];
    const taken = Combat.strike(atk, dfd, card, fixedRng(15)).dmg;
    near(taken / base, 0.8, 0.03, '受击方减伤 20% → 伤害 ×0.8');
}

/* ---------------------------------------------------------------- 5 */
group('[5] 护盾先于生命值扣除');
{
    const t = mk({ name: '守', hp: { cur: 1000, max: 1000 } });
    eq(Combat.absorbShield(t, 100), 0, '没有护盾时吸收 0');
    t.shield = 300;
    eq(Combat.absorbShield(t, 100), 100, '有盾时先扣盾');
    eq(t.shield, 200, '护盾池减少 100');
    eq(Combat.absorbShield(t, 500), 200, '伤害超过护盾时只吸到盾的上限');
    eq(t.shield, 0, '护盾被打空');
    eq(t.hp.cur, 1000, '护盾期间生命值未变化');
}

/* ---------------------------------------------------------------- 6 */
group('[6] 命中特效：护盾 / 持续伤害 / 控制 / 减命中');
{
    const st = fakeSt();
    const actor = mk({ name: '施法者' });
    const target = mk({ name: '受害者', hp: { cur: 1000, max: 1000 } });

    // 护盾
    Combat.applyOnHit(st, actor, target, { effects: [{ id: 'shield', grade: 1 }] }, { dmg: 0, _roll: 10 });
    ok(target.shield > 0, '护盾生效，池子 > 0', target.shield);
    ok(target.status.some(s => s.id === 'shield'), '护盾带持续时间状态');

    // 持续伤害：流血
    Combat.applyOnHit(st, actor, target, { effects: [{ id: 'bleed', grade: 1 }] }, { dmg: 0, _roll: 10 });
    const dot = target.status.find(s => s.id === 'bleed');
    ok(dot && dot.dot > 0, '流血带每击伤害值', dot && dot.dot);
    const before = target.hp.cur;
    Combat.turnStartFor(st, target);
    ok(target.hp.cur < before, '流血在回合开始扣血', { before, after: target.hp.cur });

    // 减命中
    Combat.applyOnHit(st, actor, target, { effects: [{ id: 'hit_down', grade: 1 }] }, { dmg: 0, _roll: 10 });
    ok(Combat.modsFor(target).hit < 0, '减命中生效（modsFor.hit < 0）', Combat.modsFor(target).hit);

    // 眩晕：本击不能行动
    const t2 = mk({ name: '被控' });
    Combat.applyOnHit(st, actor, t2, { effects: [{ id: 'stun', grade: 2 }] }, { dmg: 0, _roll: 10 });
    eq(Combat.turnStartFor(st, t2), true, '眩晕 → 本击失去行动');
    eq(Combat.turnStartFor(st, t2), false, '眩晕到期后恢复行动');

    // 状态到期：1 回合的状态只活 1 击
    const t3 = mk({ name: '短状态' });
    Combat.addStatus(t3, { id: 'regen', t: 1, regen: 30 });
    Combat.turnStartFor(st, t3);
    eq(t3.status.length, 0, '1 回合状态在 1 次结算后清除');
}

/* ---------------------------------------------------------------- 7 */
group('[7] 旧存档兼容');
{
    const old = {
        allies: [{ id: 'hero', name: '你', hp: { cur: 10, max: 10 }, mp: { cur: 0, max: 0 }, sp: { cur: 0, max: 0 } }],
        enemies: [], log: [], lines: [], events: [], plans: {},
    };
    const b = normalizeBattle(old);
    eq(b.allies[0].shield, 0, '旧档补 shield = 0');
    ok(Array.isArray(b.allies[0].status), '旧档补 status = []');
    ok(Array.isArray(b.allies[0].mods), '旧档补 mods = []');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
