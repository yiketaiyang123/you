/**
 * tools/test_element_combat.mjs
 * 战斗引擎接入验收：攻击/动作/装备/被动/消耗品/领域/区域/冻结/蓄势/存档。
 */
import assert from 'node:assert/strict';
import Combat, {
    createBattle, cardsOf, playCard, skipTurn, beginRound, finish, findFighter,
} from '../src/combat-v7.js';

const ok = (cond, msg) => assert.ok(cond, msg);
const eq = (a, b, msg) => assert.deepEqual(a, b, msg);

function mkEnemy(i, extra = {}) {
    return {
        id: 'e' + i, name: '敌' + i,
        attrs: { str: 1, agi: 1, con: 1, int: 1, spi: 1 },
        hp: { cur: 500000, max: 500000 }, eva: 0, hit: 0, def: 0,
        ...extra,
    };
}
function mkHero(over = {}) {
    return {
        id: 'hero', name: '主角',
        attrs: { str: 100, agi: 1000, con: 100, int: 999, spi: 999 },
        hp: { cur: 500000, max: 500000 },
        mp: { cur: 500, max: 500 }, sp: { cur: 500, max: 500 },
        hit: 1000, eva: 0, ...over,
    };
}
function attackCard(over = {}) {
    return {
        name: '霜暴', kind: 'atk', power: 100, pct: 1, quality: '稀有',
        elements: 'Ⅲ风 Ⅲ水 Ⅲ水', target: '3名敌方',
        tags: ['敏捷', '3名敌方', '核心功能：伤害'], ...over,
    };
}
function battle(hero, enemies = [mkEnemy(1), mkEnemy(2), mkEnemy(3)], seed = 'element-combat') {
    const st = createBattle({ allies: [hero], enemies, seed });
    return st;
}
function cardOf(st, actor, name) {
    const c = cardsOf(actor).find(x => x.name === name);
    assert.ok(c, `找不到卡：${name}`);
    return c;
}

/* ---------- [1] 攻击技能：一次命中 + 顺序效果链 ---------- */
{
    const st = battle(mkHero({ skills: [attackCard()] }));
    const hero = st.allies[0];
    const card = cardOf(st, hero, '霜暴');
    eq(card.hasElementData, true);
    eq(card.resolvedEffect.valid, true);
    eq(card.resolvedEffect.carrier, 'attack');
    const r = playCard(st, hero, card, ['e1']);
    eq(r.ok, true);
    const e1 = findFighter(st, 'e1');
    const hitEvents = st.events.filter(e => e.kind === 'hit' && e.targetId === 'e1');
    eq(hitEvents.length, 1, '基础倍率只掷一次命中 d20');
    const direct = st.events.filter(e => e.kind === 'element-damage' && e.targetId === 'e1'
        && ['霜暴', '霜暴回廊'].includes(e.name));
    eq(direct.map(e => e.value), [-83, -108], '1.2 → 1.2.3 直接追加伤害');
    eq(e1.status.find(s => s.id === 'elem-chill').stacks, 2, '两次前缀各叠一层寒意');
    const chainEvents = st.events.filter(e => e.kind === 'element');
    eq(chainEvents.map(e => e.effectId), ['element.风水.2', 'element.风水水.3']);
    ok(st.lines.some(l => l.includes('霜暴') && l.includes('元素组合')));
}

/* ---------- [2] 失手：伤害与控制都不生效 ---------- */
{
    const st = battle(mkHero({ skills: [attackCard()] }), [mkEnemy(1, { eva: 100000 })]);
    const hero = st.allies[0];
    const before = st.enemies[0].hp.cur;
    const r = playCard(st, hero, cardOf(st, hero, '霜暴'), ['e1']);
    eq(r.ok, true);
    eq(st.enemies[0].hp.cur, before, '失手不能造成追加伤害');
    eq(st.events.some(e => e.kind === 'element' || e.kind === 'element-damage'), false);
    eq(st.enemies[0].status.length, 0, '失手不能挂元素状态');
}

/* ---------- [3] 动作技能：护盾 / 反震，不产生即时伤害 ---------- */
{
    const hero = mkHero({
        skills: [{
            name: '土盾', kind: 'act', quality: '优良', elements: 'Ⅱ土 Ⅱ土',
            target: '自身', tags: ['体质', '自身', '核心功能：增益'],
        }],
    });
    const st = battle(hero, [mkEnemy(1)]);
    const h = st.allies[0];
    const before = st.enemies[0].hp.cur;
    const card = cardOf(st, h, '土盾');
    eq(card.resolvedEffect.carrier, 'action');
    eq(card.resolvedEffect.effectChain.every(e => e.numbers.directDamage === 0), true);
    eq(playCard(st, h, card).ok, true);
    eq(h.shield, 85);
    eq(st.enemies[0].hp.cur, before);
    eq(st.events.some(e => e.kind === 'hit' || e.kind === 'element-damage'), false);
    ok(h.status.some(s => s.id === 'shield' && s.name === '元素护盾'));
    ok(h.status.some(s => s.id === 'elem-thorns'));
}

/* ---------- [4] 动作控制：独立属性对抗，不造成伤害 ---------- */
{
    const hero = mkHero({
        skills: [{
            name: '水阵', kind: 'act', quality: '稀有', elements: 'Ⅲ水 Ⅲ水 Ⅱ冥',
            target: '3名敌方', tags: ['智力', '3名敌方', '核心功能：控制'],
        }],
    });
    const st = battle(hero, [mkEnemy(1), mkEnemy(2)]);
    const h = st.allies[0];
    const before = st.enemies.map(e => e.hp.cur);
    const card = cardOf(st, h, '水阵');
    eq(playCard(st, h, card, ['e1', 'e2']).ok, true);
    eq(st.enemies.map(e => e.hp.cur), before, '动作控制不能造成即时伤害');
    const contests = st.events.filter(e => e.kind === 'element-contest');
    ok(contests.length >= 4, '冻结/迟缓/幻惑各自做属性对抗');
    ok(contests.every(e => e.pass === true), '高属性施法者应通过对抗');
    ok(st.events.some(e => e.kind === 'hit') === false);
    const e1 = findFighter(st, 'e1');
    ok(e1.status.some(s => s.id === 'elem-freeze'));
    ok(e1.status.some(s => s.id === 'elem-slow'));
    ok(e1.status.some(s => s.id === 'elem-confuse'));
    const e2 = findFighter(st, 'e2');
    ok(e2.status.some(s => s.id === 'elem-freeze'), '多目标都生效');
}

/* ---------- [5] 区域：使用时布置，下一回合开始触发并递减 ---------- */
{
    const hero = mkHero({
        skills: [{
            name: '风阵', kind: 'act', quality: '优良', elements: 'Ⅱ风 Ⅱ水',
            target: '3名敌方', tags: ['敏捷', '3名敌方', '核心功能：控制'],
        }],
    });
    const st = battle(hero, [mkEnemy(1), mkEnemy(2)]);
    const h = st.allies[0];
    const card = cardOf(st, h, '风阵');
    ok(card.resolvedEffect.effectChain[0].ops.some(o => o.op === 'zone'), '风水控制必须生成区域');
    eq(playCard(st, h, card, ['e1', 'e2']).ok, true);
    eq(st.zones.length, 1);
    eq(st.zones[0].ops.map(o => o.op).includes('control'), true);
    const before = st.enemies[0].hp.cur;
    beginRound(st);
    ok(findFighter(st, 'e1').status.some(s => s.id === 'elem-zone-slow'), '区域在下一回合开始触发');
    eq(st.enemies[0].hp.cur, before, '区域不为动作技能补即时伤害');
    eq(st.zones.length, 1, '区域持续 2 回合，第一次触发后剩 1');
    eq(st.zones[0].turns, 1);
    beginRound(st);
    eq(st.zones.length, 0, '区域到期移除');
}

/* ---------- [6] 装备 / 被动编译成常驻效果与触发器 ---------- */
{
    const hero = mkHero({
        equip: [
            { name: '烈风刃', slot: 'weapon', type: '武器', quality: '优良', elements: 'Ⅱ火 Ⅱ风' },
            { name: '岩甲', slot: 'armor', type: '防具', quality: '优良', elements: 'Ⅱ土 Ⅱ土' },
            { name: '护符', slot: 'accessory', type: '饰品', quality: '优良', elements: 'Ⅱ风 Ⅱ土' },
        ],
        passiveSkills: [
            { name: '灼心', passive: true, quality: '优良', elements: 'Ⅱ火 Ⅱ火' },
        ],
        skills: [attackCard({ name: '烈斩', elements: 'Ⅱ火 Ⅱ风', quality: '优良', target: '单体敌方', tags: ['力量', '单体敌方', '核心功能：伤害'] })],
    });
    const st = battle(hero, [mkEnemy(1)]);
    const h = st.allies[0];
    const statics = h.status.filter(s => s.permanent);
    ok(statics.some(s => s.mods && s.mods.hit === 1), '武器/被动编译出常驻命中');
    ok(statics.some(s => s.mods && s.mods.eva === 1), '饰品编译出常驻闪避');
    ok(statics.some(s => s.mods && s.mods.init === 1), '饰品编译出常驻先攻');
    ok(statics.some(s => s.thornsPct > 0), '防具编译出常驻反震');
    eq(Combat.statMods(h).hit >= 2, true);
    const onHitSources = h.elementTriggers.onHit.map(t => t.sourceName);
    ok(onHitSources.includes('烈风刃') && onHitSources.includes('灼心'));
    const onAttackedSources = h.elementTriggers.onAttacked.map(t => t.sourceName);
    ok(onAttackedSources.includes('岩甲'));
    eq(playCard(st, h, cardOf(st, h, '烈斩'), ['e1']).ok, true);
    const e1 = findFighter(st, 'e1');
    ok(e1.status.some(s => s.id === 'elem-burn'), '武器/被动的命中触发应挂上灼烧');
    ok(st.events.some(e => e.kind === 'element-trigger' && e.when === 'onHit'));
    // 敌方反击：触发防具的受击护盾
    skipTurn(st);
    eq(st.activeId, 'e1');
    const enemy = st.enemies[0];
    enemy.skills = [{ name: '爪击', kind: 'atk', power: 50, pct: 1, target: '单体敌方', quality: '普通', tags: ['力量', '单体敌方', '核心功能：伤害'] }];
    playCard(st, enemy, cardOf(st, enemy, '爪击'), ['hero']);
    ok(st.events.some(e => e.kind === 'element-trigger' && e.when === 'onAttacked'), '受击应触发防具效果');
    ok(h.shield > 0, '受击触发护盾');
}

/* ---------- [7] 消耗品：一次性动作卡，不得产生直接攻击伤害 ---------- */
{
    const hero = mkHero({
        items: [{
            name: '火符', kind: 'act', item: true, quality: '优良', elements: 'Ⅱ火 Ⅱ火',
            target: '单体敌方', uses: 2, tags: ['力量', '单体敌方', '核心功能：减益'],
        }],
    });
    const st = battle(hero, [mkEnemy(1)]);
    const h = st.allies[0];
    const before = st.enemies[0].hp.cur;
    const card = cardOf(st, h, '火符');
    eq(card.resolvedEffect.carrier, 'consumable');
    eq(card.resolvedEffect.effectChain.every(e => e.numbers.directDamage === 0), true);
    eq(playCard(st, h, card, ['e1']).ok, true);
    eq(st.enemies[0].hp.cur, before);
    ok(st.events.some(e => e.kind === 'hit') === false);
    ok(findFighter(st, 'e1').status.some(s => s.id === 'elem-burn'));
    ok(st.itemUses.includes('火符'));
}

/* ---------- [8] 领域：群体对象 / ruleMods / 三选一 / 存档 / 死亡消散 / 收战清理 ---------- */
{
    const hero = mkHero({
        skills: [{
            name: '炽世', kind: 'atk', power: 100, pct: 1, quality: '史诗',
            elements: 'Ⅳ火 Ⅳ火 Ⅳ火 Ⅳ火', target: '全体敌方',
            tags: ['力量', '全体敌方', '核心功能：伤害'], domainOption: '燎原',
        }],
    });
    const st = battle(hero, [mkEnemy(1), mkEnemy(2)]);
    const h = st.allies[0];
    const before = st.enemies.map(e => e.hp.cur);
    const card = cardOf(st, h, '炽世');
    eq(card.resolvedEffect.rank, '领域');
    eq(card.resolvedEffect.effectChain.every(e => e.group), true);
    eq(playCard(st, h, card).ok, true);
    eq(st.auras.length, 1);
    const aura = st.auras[0];
    eq(aura.elementDomain, true);
    eq(aura.rank, '领域');
    eq(aura.name, '炽世领域');
    eq(aura.choice.domain.name, '燎原');
    ok(aura.ruleMods.some(r => r.flag === 'burnSpread'));
    ok(aura.ruleMods.some(r => r.source === 'domain-option' && r.name === '燎原'));
    ok(st.enemies.every((e, i) => e.hp.cur < before[i]), '三条前缀效果转为群体伤害');
    ok(st.enemies.every(e => e.status.some(s => s.id === 'elem-burn' && s.auraId === aura.auraId)));
    ok(st.enemies.every(e => e.status.filter(s => s.id === 'elem-burn').every(s => s.elementDomain === true)));
    // 存档：领域、ruleMods、解析后的卡牌都随战斗状态走
    const copy = JSON.parse(JSON.stringify(st));
    eq(copy.auras[0].elementDomain, true);
    ok(copy.auras[0].ruleMods.some(r => r.flag === 'burnSpread'));
    eq(copy.auras[0].choice.domain.name, '燎原');
    const copyCard = cardsOf(copy.allies[0]).find(c => c.name === '炽世');
    eq(copyCard.resolvedEffect.rank, '领域');
    eq(copyCard.resolvedEffect.effectChain[0].group, true);
    eq(copyCard.resolvedEffect.effectChain[0].effectId, card.resolvedEffect.effectChain[0].effectId);
    eq(copyCard.resolvedEffect.effectChain[0].numbers.directDamage, card.resolvedEffect.effectChain[0].numbers.directDamage);
    // 下一回合领域规则仍在
    beginRound(st);
    eq(st.auras.length, 1);
    // 施法者死亡：领域与领域状态立即消散
    h.hp.cur = 0; h.alive = false;
    beginRound(st);
    eq(st.auras.length, 0);
    ok(st.enemies.every(e => !e.status.some(s => s.id === 'elem-burn')));
    // 收战清理（换一场重新验证）
    const st2 = battle(mkHero({ skills: [card] }), [mkEnemy(3), mkEnemy(4)]);
    playCard(st2, st2.allies[0], cardOf(st2, st2.allies[0], '炽世'));
    eq(st2.auras.length, 1);
    finish(st2, '停战');
    eq(st2.auras.filter(a => a.elementDomain).length, 0);
    ok(st2.enemies.every(e => e.status.every(s => !s.elementDomain && !String(s.id).startsWith('elem-'))));
}

/* ---------- [9] 冻结：跳过下一次行动（两个槽视为已用） ---------- */
{
    const hero = mkHero({
        skills: [{
            name: '冰封', kind: 'act', quality: '优良', elements: 'Ⅱ水 Ⅱ水',
            target: '单体敌方', tags: ['智力', '单体敌方', '核心功能：控制'],
        }],
    });
    const st = battle(hero, [mkEnemy(1)]);
    const h = st.allies[0];
    eq(playCard(st, h, cardOf(st, h, '冰封'), ['e1']).ok, true);
    const e1 = findFighter(st, 'e1');
    ok(e1.status.some(s => s.id === 'elem-freeze' && s.stunActions === 1));
    skipTurn(st);
    eq(st.activeId, 'e1');
    eq(e1.slots.attack, true);
    eq(e1.slots.action, true);
    eq(e1.status.some(s => s.id === 'elem-freeze'), false);
    ok(st.events.some(e => e.kind === 'freeze'));
}

/* ---------- [10] 蓄势：下一次攻击并进基础伤害并消耗 ---------- */
{
    const hero = mkHero({
        skills: [
            { name: '激励', kind: 'act', quality: '优良', elements: 'Ⅱ火 Ⅱ火', target: '自身', tags: ['力量', '自身', '核心功能：增益'] },
        ],
    });
    const st = battle(hero, [mkEnemy(1)]);
    const h = st.allies[0];
    eq(playCard(st, h, cardOf(st, h, '激励')).ok, true);
    const charge = h.status.find(s => s.id === 'elem-charge');
    ok(charge && charge.charge === 23, '130 × 0.18 = 23');
    eq(playCard(st, h, cardOf(st, h, '普通攻击'), ['e1']).ok, true);
    eq(h.status.some(s => s.id === 'elem-charge'), false);
    ok(st.events.some(e => e.kind === 'element-charge-use' && e.value === 23));
}

/* ---------- [11] 治疗 / 净化 / 资源回复 ---------- */
{
    const hero = mkHero({
        hp: { cur: 1000, max: 500000 }, sp: { cur: 100, max: 500 },
        skills: [{
            name: '回春', kind: 'act', quality: '优良', elements: 'Ⅱ水 Ⅱ水',
            target: '自身', tags: ['智力', '自身', '核心功能：治疗'],
        }],
    });
    const st = battle(hero, [mkEnemy(1)]);
    const h = st.allies[0];
    h.status.push({ id: 'test-debuff', name: '测试负面', sign: 'neg', turns: 2, t: 2 });
    eq(playCard(st, h, cardOf(st, h, '回春')).ok, true);
    ok(h.hp.cur > 1000, '直接治疗');
    ok(h.sp.cur > 100, '资源回复');
    eq(h.status.some(s => s.id === 'test-debuff'), false, '净化移除负面状态');
    ok(h.status.some(s => s.id === 'elem-regen'), '附带持续治疗');
}

/* ---------- [12] 无法识别的元素卡：整张卡不可用 ---------- */
{
    const hero = mkHero({
        skills: [{
            name: '坏卡', kind: 'atk', power: 100, quality: '稀有', elements: 'Ⅲ风 Ⅲ水',
            target: '单体敌方', tags: ['敏捷', '单体敌方', '核心功能：伤害'],
        }],
    });
    const st = battle(hero, [mkEnemy(1)]);
    const card = cardOf(st, st.allies[0], '坏卡');
    eq(card.resolvedEffect.valid, false);
    eq(card.resolvedEffect.invalidReason, '元素组合未识别');
    eq(card.resolvedEffect.effectChain.length, 0);
    const r = playCard(st, st.allies[0], card, ['e1']);
    eq(r.ok, false);
    ok(/元素组合未识别/.test(r.reason));
    eq(st.enemies[0].hp.cur, 500000);
}

/* ---------- [13] 存档往返：解析结果不重算 ---------- */
{
    const st = battle(mkHero({ skills: [attackCard()] }));
    const h = st.allies[0];
    const before = cardsOf(h).find(c => c.name === '霜暴').resolvedEffect;
    const copy = JSON.parse(JSON.stringify(st));
    const after = cardsOf(copy.allies[0]).find(c => c.name === '霜暴').resolvedEffect;
    eq(after.effectChain.map(e => [e.name, e.numbers.directDamage, e.effectId]),
        before.effectChain.map(e => [e.name, e.numbers.directDamage, e.effectId]));
    eq(after.style, before.style);
}

console.log('元素战斗接入测试通过：攻击/动作/装备/被动/消耗品/领域/区域/冻结/蓄势/存档全部覆盖');
