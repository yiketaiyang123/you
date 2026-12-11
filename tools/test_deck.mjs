/**
 * 配牌层测试（Node 18+）
 *   node tools/test_deck.mjs
 *
 * 验八件事：
 *   1. 技能 → 卡 的翻译（攻/动槽、威力、消耗、冷却、次数）
 *   2. 宽松配牌入参（对象 / [[攻,动]×3] / 空槽）
 *   3. 整副牌预检：资源按击序推算、冷却、次数、双槽冲突
 *   4. 配牌不扣资源，出牌才扣
 *   5. 一轮 3 击、每击 1 攻 + 1 动、记账正确
 *   6. 冷却真的生效（v2.0 的死字段修复）
 *   7. 防御挡到「自己下一次行动前」（v2.0 只对先手生效的修复）
 *   8. 敌人/队友自动配牌：非空、确定性、资源可付
 */
import Combat from '../src/combat-keeper.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  PASS', m); }
    else { fail++; console.log('  FAIL', m, x !== undefined ? '  -> ' + JSON.stringify(x) : ''); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

const SKILL_BOOK = [
    { name: '轻击', base: { power: 60 }, quality: '普通', cost: 10 },      // 攻槽 · 无 CD，可连放
    { name: '破甲斩', base: { power: 100 }, quality: '稀有', cost: 20 },   // 攻槽 · 稀有 → CD1
    { name: '烈火诀', base: { power: 200 }, quality: '史诗', cost: 60, cd: 2 },
    { name: '巨力斩', base: { power: 80 }, quality: '普通', cost: 60 },    // 贵但无 CD
    { name: '治疗术', kind: 'heal', power: 50, cost: 30, target: 'self' }, // 动槽 · 治疗
    { name: '据守', kind: 'defend' },                                     // 动槽 · 减伤
];

function mk(opts = {}) {
    return Combat.buildEncounter({
        seed: opts.seed || 'deck-1',
        allies: [{
            id: 'hero', name: '卡恩', tier: '三',
            attrs: { str: 20, agi: 12, con: 15, int: 10, spi: 8 },
            atk: 100, def: 100, hit: 20, eva: 0,
            hp: { cur: opts.hp || 1000, max: 1000 },
            mp: { cur: opts.mp != null ? opts.mp : 100, max: 100 },
            sp: { cur: 100, max: 100 },
            skills: opts.skills || SKILL_BOOK,
        }],
        enemies: opts.enemies || [{
            id: 'dummy', name: '木桩', tier: '一',
            attrs: { str: 0, agi: 0, con: 0, int: 0, spi: 0 },
            atk: 0, def: 0, hit: 0, eva: 99,
            hp: { cur: 9999, max: 9999 },
        }],
    });
}

/* ---------------------------------------------------------------- 1 */
group('[1] 技能 → 卡：槽位、威力、消耗、冷却');
const SK = (n) => SKILL_BOOK.find(x => x.name === n);
const cA = Combat.toCard(SK('破甲斩'));
eq(cA.kind, 'atk', '破甲斩 → 攻槽');
eq(cA.power, 100, '威力取 base.power');
eq(cA.cost.mp, 20, '消耗取 cost');
eq(cA.cd, 1, '稀有 → 缺省 CD1');

const cB = Combat.toCard(SK('烈火诀'));
eq(cB.cd, 2, '显式 cd 优先');

const cC = Combat.toCard(SK('治疗术'));
eq(cC.kind, 'act', '治疗 → 动槽');
eq(cC.heal, 50, '治疗牌带 heal');
eq(cC.target, 'self', 'target=self 保留');

eq(Combat.toCard('据守').kind, 'defend', '据守 → 防御牌');
eq(Combat.toCard('普通攻击').basic, true, '普攻标记 basic');
eq(Combat.toCard('逃跑').kind, 'flee', '逃跑 → flee');
eq(Combat.toCard({ name: '冰霜护盾' }).kind, 'act', '名字带「护盾」→ 动槽');
eq(Combat.toCard({ name: '陨石术', base: { power: 300 } }).kind, 'atk', '有威力 → 攻槽');
eq(Combat.toCard({ name: '秘术', base: { power: 9 }, slotCost: 'action' }).kind, 'act', 'slotCost=action 强制动槽');
eq(Combat.toCard({ name: '秘术', base: { power: 9 }, slotCost: 'both' }).twoSlots, true, 'slotCost=both 吃两槽');

/* ---------------------------------------------------------------- 2 */
group('[2] 宽松配牌入参');
const st0 = mk();
const d1 = Combat.normalizeDeck([
    { attack: { name: '破甲斩' }, action: { kind: 'defend' } },
    {}, {},
], st0);
eq(d1.length, 3, '对象写法 → 3 击');
eq(d1[0].attack.name, '破甲斩', '第 1 击攻槽');
eq(d1[0].action.kind, 'defend', '第 1 击动槽');
eq(d1[1].attack, null, '空对象 → 空槽');

const d2 = Combat.normalizeDeck([['破甲斩', '据守'], null, ['烈火诀', '治疗术']], st0);
eq(d2.length, 3, '[[攻,动]×3] 写法 → 3 击');
eq(d2[0].action.name, '据守', '数组第 2 位 → 动槽');
eq(d2[2].attack.name, '烈火诀', '第 3 击攻槽');

const d3 = Combat.normalizeDeck([], st0);
eq(d3.length, 3, '空数组仍补齐 3 击');
eq(d3.every(b => !b.attack && !b.action), true, '全空');

/* ---------------------------------------------------------------- 3 */
group('[3] 整副牌预检');
const okDeck = Combat.validateDeck(st0, [
    { attack: { name: '轻击' }, action: { kind: 'defend' } },
    { attack: { name: '轻击' }, action: { kind: 'defend' } },
    { attack: { name: '轻击' }, action: { kind: 'defend' } },
], st0.allies[0]);
eq(okDeck.ok, true, 'MP100 付得起 3 次 10 → 通过');
eq(okDeck.slots.filter(s => s.status === 'ok').length, 6, '6 槽全绿');

const poorDeck = Combat.validateDeck(st0, [
    { attack: { name: '巨力斩' } },
    { attack: { name: '巨力斩' } },
    {},
], st0.allies[0]);
eq(poorDeck.ok, false, 'MP100 付不起两次 60');
eq(poorDeck.slots[2].status, 'cost', '第 2 击标 cost');
eq(poorDeck.slots[2].note, 'MP 差 20', '缺口写清');

const cdDeck = Combat.validateDeck(st0, [
    { attack: { name: '烈火诀' } },
    { attack: { name: '烈火诀' } },
    {},
], mk({ mp: 300 }).allies[0]);
eq(cdDeck.slots[2].status, 'cd', '同卡两击连放 → 第 2 击被判冷却');
eq(cdDeck.slots[2].note, '还需 2 击', 'CD2 → 还要等 2 击');

const bothDeck = Combat.validateDeck(st0, [
    { attack: { name: '秘术', slotCost: 'both' }, action: { kind: 'defend' } },
    {}, {},
], st0.allies[0]);
eq(bothDeck.slots[1].status, 'slot', '双槽技能占满动槽');

/* ---------------------------------------------------------------- 4 */
group('[4] 配牌不扣资源，出牌才扣');
const st1 = mk();
const mpBefore = st1.allies[0].mp.cur;
Combat.plan(st1, [
    { attack: { name: '轻击' }, action: { kind: 'defend' } },
    { attack: { name: '轻击' }, action: { kind: 'defend' } },
    { attack: { name: '轻击' }, action: { kind: 'defend' } },
]);
eq(st1.allies[0].mp.cur, mpBefore, 'plan() 后 MP 未变');
Combat.step(st1);
eq(st1.allies[0].mp.cur, mpBefore - 10, 'step() 一击后扣 10');

/* ---------------------------------------------------------------- 5 */
group('[5] 一轮 3 击，每击 1 攻 + 1 动');
const st2 = mk();
Combat.plan(st2, [
    { attack: { name: '轻击' }, action: { kind: 'defend' } },
    { attack: { name: '轻击' }, action: { kind: 'defend' } },
    { attack: { name: '轻击' }, action: { kind: 'defend' } },
]);
Combat.step(st2);
eq(st2.beat, 1, '第 1 击');
eq(st2.beatInRound, 1, '本轮第 1 击');
eq(st2.round, 0, '一轮未走完，round 还是 0');
Combat.runRound(st2);
eq(st2.beat, 3, '一轮 3 击');
eq(st2.round, 1, '一轮结束 round=1');
eq(st2.beatInRound, 0, '击计数归零');
eq(Object.keys(st2.plans).length, 0, '新一轮重新配牌（plans 清空）');

const heroLines = st2.lines.filter(l => l.indexOf('卡恩') === 0 || l.indexOf('卡恩') > 0);
const atks = st2.lines.filter(l => /^\d{2}卡恩对/.test(l));
const guards = st2.lines.filter(l => /卡恩据守/.test(l));
eq(atks.length, 3, '3 次出手');
eq(guards.length, 3, '3 次据守');
ok(heroLines.length >= 6, '每击两条（攻 + 动）');

/* ---------------------------------------------------------------- 6 */
group('[6] 冷却真的生效（v2.0 是死字段）');
const st3 = mk({ mp: 300 });
Combat.plan(st3, [
    { attack: { name: '烈火诀' } },
    { attack: { name: '烈火诀' } },
    { attack: { name: '烈火诀' } },
]);
Combat.runRound(st3);
const fireLines = st3.log.filter(x => x.skill === '烈火诀' && x.word !== '未能出手');
eq(fireLines.length, 1, 'CD2 的牌一轮只放得出 1 次');
const blocked = st3.lines.filter(l => /烈火诀［未能出手/.test(l));
eq(blocked.length, 2, '第 2、3 击都被冷却拦下');

/* ---------------------------------------------------------------- 7 */
group('[7] 防御挡到自己下一次行动前');
const st4 = mk();
Combat.plan(st4, [
    { action: { kind: 'defend' } },
    { attack: { name: '破甲斩' } },
    {},
]);
Combat.step(st4);
eq(st4.allies[0].guard, 1, '第 1 击据守后 guard=1');
eq(st4.allies[0].guardBeat, 1, '记下生效击号');
Combat.step(st4);
eq(st4.allies[0].guard, 0, '自己下一次行动时清掉（不再按整轮末清）');

/* ---------------------------------------------------------------- 8 */
group('[8] 敌人 / 队友由引擎自动配牌');
const st5 = mk();
Combat.step(st5);
const enemyPlan = st5.plans.dummy;
ok(!!enemyPlan, '敌人有自动配牌');
eq(enemyPlan.length, 3, '配满 3 击');
ok(enemyPlan.every(b => b.attack && b.attack.name), '每击都有攻槽动作');
ok(enemyPlan.some(b => /突袭|重击/.test(b.attack.name)), '用的是通用战术牌');

const p1 = mk({ seed: 'same' }); Combat.step(p1);
const p2 = mk({ seed: 'same' }); Combat.step(p2);
eq(JSON.stringify(p1.plans.dummy), JSON.stringify(p2.plans.dummy), '同 seed 自动配牌一致');
ok(JSON.stringify(p1.plans.hero) === JSON.stringify(p2.plans.hero), '主角未配牌时也自动兜底');

/* ---------------------------------------------------------------- 9 */
group('[9] 战报编号与用时');
const st6 = mk();
Combat.runRound(st6);
const rep = Combat.report(st6);
ok(/^回合 \d+$/m.test(rep) && /^01/.test(rep.split('\n').find(l => /^\d{2}/.test(l)) || ''), '首个行动行以 01 开头');
ok(/^03/.test(rep.split('\n').find(l => /^03/.test(l)) || ''), '一轮里有 03');
ok(/^续 · 第 3 击结束/m.test(rep), '未分胜负的行用击数', rep);
const kill = mk({
    enemies: [{
        id: 'weak', name: '脆皮', tier: '一', attrs: { str: 0 }, atk: 0, def: 0, hit: 0, eva: 0,
        hp: { cur: 10, max: 10 },
    }],
});
Combat.runRound(kill);
ok(/^胜 \. 敌方全灭 · 用时 \d+ 击 · 友方存活 \d+ \/ \d+$/m.test(Combat.report(kill)), '结束行格式', Combat.report(kill));
eq(kill.over, true, '全灭即结束');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
