/**
 * 物品进卡池（v2.7 → v7）
 *   node tools/test_item_cards.mjs
 *
 * v2.1 通道已彻底清空（用户 2026-12-13 定），卡池与出牌一律走 src/combat-v7.js。
 *
 * 验四件事：
 *   1. 背包里的消耗品能被筛成「可结算的卡」（治疗/回蓝抠得出数值）
 *   2. 材料、装备、纯叙事道具不进卡池
 *   3. 消耗品卡在战斗里能出牌、回血、记一次使用
 *   4. 收战扣数量走 silent（只扣数、不重复治疗）
 */
import IK from '../src/item-keeper.js';
import V7 from '../src/combat-v7.js';

let pass = 0, fail = 0;
const ok = (c, m, x) => {
    if (c) { pass++; console.log('  ✓', m); }
    else { fail++; console.log('  ✗', m, x !== undefined ? '  → ' + JSON.stringify(x) : ''); }
};
const eq = (a, b, m) => ok(a === b, m, { got: a, want: b });
const group = (t) => console.log('\n' + t);

const heroAttrs = { str: 5, agi: 6, con: 6, int: 6, spi: 5 };

/* ---------------------------------------------------------------- 1 */
group('[1] 消耗品 → 卡');
{
    const sd = {
        主角: {
            生命值: { 当前: 100, 上限: { _基础: 1000, 额外: 0 } },
            法力值: { 当前: 0, 上限: { _基础: 500, 额外: 0 } },
            背包: {
                治疗药水: { 品质: '优良', 类型: '消耗品', 数量: 3, 效果: { 回春: '恢复 250 点生命' }, 描述: '淡红色的药液' },
                魔力药水: { 品质: '普通', 类型: '消耗品', 数量: 2, 描述: '恢复 80 点法力' },
                干粮: { 品质: '普通', 类型: '材料', 数量: 5, 描述: '恢复少量饥饿值' },
                生锈铁剑: { 品质: '普通', 类型: '武器', 数量: 1 },
                旧地图: { 品质: '普通', 类型: '消耗品', 数量: 1, 描述: '标注了一条密道' },
            },
            装备: {}, 技能: {},
        },
    };
    const cards = IK.consumableCards(sd, {});
    eq(cards.length, 2, '只有两件能算出数值的消耗品进卡池');
    const heal = cards.find(c => c.name === '治疗药水');
    eq(heal.heal, 250, '治疗量从「效果」里抠出来');
    eq(heal.uses, 3, '可用次数 = 数量');
    eq(heal.item, true, '标记为物品卡');
    const mp = cards.find(c => c.name === '魔力药水');
    eq(mp.mp, 80, '回蓝从「描述」里抠出来');
    ok(!cards.some(c => c.name === '旧地图'), '没有数值的叙事道具不进卡池');
    ok(!cards.some(c => c.name === '干粮'), '材料不进卡池');
    ok(!cards.some(c => c.name === '生锈铁剑'), '装备不进卡池');
}

/* ---------------------------------------------------------------- 2 */
group('[2] 卡池里能看到消耗品');
{
    const f = V7.createFighter({
        name: '测试者', level: 4, attrs: heroAttrs,
        hp: { cur: 500, max: 1000 }, mp: { cur: 100, max: 500 },
        items: [{ name: '治疗药水', kind: 'heal', item: true, heal: 250, mp: 0, uses: 3, desc: '淡红色的药液' }],
    });
    const cards = V7.cardsOf(f);
    const c = cards.find(x => x.name === '治疗药水');
    ok(!!c, '物品卡出现在卡池里');
    eq(c.kind, 'heal', '治疗卡 kind = heal（占动作槽）');
    eq(c.heal, 250, '治疗量带进来了');
    eq(c.item, true, 'item 标记保留');
    eq(c.uses, 3, '每场次数 = 数量');
    eq(c.desc, '淡红色的药液', '卡面描述保留');
}

/* ---------------------------------------------------------------- 1b */
group('[1b] 攻击消耗品 → 卡：绝对伤害');
{
    const sd = {
        主角: {
            背包: {
                霜爆瓶: {
                    品质: '史诗', 类型: '消耗品', 数量: 1,
                    效果: { 爆炸: '对［2名敌方］［使用后］造成［900点冰冷伤害］，［施加4级命中-］［施加4级闪避-］［持续2回合］' },
                },
                火焰瓶: { 品质: '普通', 类型: '消耗品', 数量: 2, 描述: '造成 120 点灼热伤害' },
            },
            装备: {}, 技能: {},
        },
    };
    const cards = IK.consumableCards(sd, {});
    const bomb = cards.find(c => c.name === '霜爆瓶');
    ok(!!bomb, '攻击道具进入卡池');
    eq(bomb && bomb.kind, 'atk', '攻击道具 kind = atk');
    eq(bomb && bomb.absoluteDamage, 900, '绝对伤害从数值段读出');
    eq(bomb && bomb.dmgType, '冰冷', '伤害类型读出');
    eq(bomb && bomb.target, '2名敌方', '目标从效果行读出');
    eq(bomb && bomb.uses, 1, '每场次数 = 数量');
    const fire = cards.find(c => c.name === '火焰瓶');
    eq(fire && fire.absoluteDamage, 120, '描述里的绝对值伤害也能读出');
}

group('[1c] 攻击消耗品在战斗里按绝对伤害结算');
{
    const sd = {
        主角: {
            背包: {
                霜爆瓶: {
                    品质: '史诗', 类型: '消耗品', 数量: 1,
                    效果: { 爆炸: '对［2名敌方］［使用后］造成［900点冰冷伤害］，［施加4级命中-］［施加4级闪避-］［持续2回合］' },
                },
            },
            装备: {}, 技能: {},
        },
    };
    const card = IK.consumableCards(sd, {}).find(c => c.name === '霜爆瓶');
    const f = V7.createFighter({
        id: 'hero', name: '主角', level: 4, attrs: heroAttrs, hit: 80, atk: 9999,
        hp: { cur: 1000, max: 1000 }, items: [card],
    });
    const st = V7.createBattle({
        seed: 'item-atk',
        allies: [f],
        enemies: [{ name: '木桩', level: 1, attrs: { str: 0, agi: 0, con: 0, int: 0, spi: 0 }, def: 0, eva: 0, hp: { cur: 5000, max: 5000 } }],
    });
    const hero = st.allies[0];
    const enemy = st.enemies[0];
    let guard = 0;
    while (!st.over && st.activeId !== hero.id && guard++ < 20) V7.autoAct(st);
    ok(!st.over && st.activeId === hero.id, '能推进到主角行动', { activeId: st.activeId, over: st.over });
    const before = enemy.hp.cur;
    const c = V7.cardsOf(hero).find(x => x.name === '霜爆瓶');
    const r = V7.playCard(st, hero.id, c, [enemy.id]);
    ok(r.ok, '攻击道具出牌成功', r);
    eq(enemy.hp.cur, 3200, '900 绝对伤害 × 暴击 2.0 = 1800（没有叠加 9999 攻击或属性）');
    ok((st.itemUses || []).includes('霜爆瓶'), '记下一次消耗品使用');
}

/* ---------------------------------------------------------------- 3 */
group('[3] 战斗里出牌：回血 + 记一次使用');
{
    const st = V7.createBattle({
        seed: 'item#1',
        allies: [{
            name: '主角', level: 4, attrs: heroAttrs,
            hp: { cur: 300, max: 1000 }, mp: { cur: 0, max: 500 },
            items: [{ name: '治疗药水', kind: 'heal', item: true, heal: 250, mp: 0, uses: 3 }],
        }],
        enemies: [{ name: '木桩', level: 1, attrs: { str: 0, agi: 0, con: 0, int: 0, spi: 0 }, hp: { cur: 50, max: 50 } }],
    });
    const hero = st.allies[0];
    let guard = 0;
    while (!st.over && st.activeId !== hero.id && guard++ < 20) V7.autoAct(st);
    ok(!st.over && st.activeId === hero.id, '能推进到主角行动', { activeId: st.activeId, over: st.over });
    const before = hero.hp.cur;
    const card = V7.cardsOf(hero).find(c => c.name === '治疗药水');
    const r = V7.playCard(st, hero.id, card, [hero.id]);
    ok(r.ok, '出牌成功', r);
    ok(hero.hp.cur > before, '用药后生命值上升', { before, after: hero.hp.cur });
    eq((st.itemUses || []).length, 1, '记下了 1 次消耗品使用');
    eq(st.itemUses[0], '治疗药水', '记的是药名');
}

/* ---------------------------------------------------------------- 4 */
group('[4] 收战扣数量：只扣数、不重复治疗');
{
    const sd = {
        主角: {
            生命值: { 当前: 300, 上限: { _基础: 1000, 额外: 0 } },
            法力值: { 当前: 0, 上限: { _基础: 500, 额外: 0 } },
            背包: { 治疗药水: { 品质: '优良', 类型: '消耗品', 数量: 4, 效果: { 回春: '恢复 250 点生命' } } },
            装备: {}, 技能: {},
        },
    };
    const r = IK.useItem(sd, {}, '治疗药水', 1, { silent: true });
    eq(r.ok, true, 'silent 用法成功');
    eq(sd.主角.背包['治疗药水']['数量'], 3, '数量 -1');
    eq(sd.主角.生命值.当前, 300, '生命值没被二次治疗（仍由战斗写回）');
    const r2 = IK.useItem(sd, {}, '治疗药水', 1);
    eq(sd.主角.生命值.当前, 550, '非 silent 时才结算治疗');
}

/* ---------------------------------------------------------------- 5 */
group('[5] 记录带全量字段');
{
    const rec = IK.forge({
        名称: '治疗药水', 品质: '优良', 类型: '消耗品',
        标签: ['药水', '一次性'],
        效果: { 回春: '恢复 250 点生命' },
        描述: '淡红色的药液', 制作域: '炼丹', 数量: 3,
    }, 'bag', 's', null);
    ok(rec.fields && rec.fields['制作域'] === '炼丹', '没解析过的字段也原样留着', rec.fields && rec.fields['制作域']);
    eq(rec.effectText, '回春：恢复 250 点生命', '效果转成可读文本');
    eq(rec.fields['数量'], 3, '数量也在快照里');
}

/* ---------------------------------------------------------------- 6 */
group('[6] 老记录补描述（重进会话后卡面不掉描述）');
{
    let mem = {};
    const keeper = IK.createKeeper({
        store: { get: () => mem, set: (v) => { mem = v; } },
        salt: 's',
        log: () => {},
    });
    const sd = {
        主角: {
            背包: { 旧剑: { 品质: '普通', 类型: '武器', 描述: '一柄蒙尘的旧剑', 效果: { 锋锐: '挥砍 +10' } } },
            装备: {}, 技能: {},
        },
    };
    // 伪造 v2.6 时代的旧记录：有数值、没有 desc/type/effectText
    mem = {
        items: {
            'bag:旧剑': {
                name: '旧剑', slot: 'weapon', quality: '普通', unique: false,
                base: { atk: 37 }, mods: [], effects: [], parsed: true,
            },
        },
        seen: {},
    };
    keeper.reconcile(sd);
    const rec = mem.items['bag:旧剑'];
    eq(rec.desc, '一柄蒙尘的旧剑', '描述被补上了');
    eq(rec.type, '武器', '类型被补上了');
    eq(rec.effectText, '锋锐：挥砍 +10', '效果文本被补上了');
    eq(rec.base.atk, 37, '数值没有重掷（还是原来那个 37）');
}

/* ---------------------------------------------------------------- 6b */
group('[6b] 当前卡面格式覆盖旧记录（单手剑 / 攻击 / 效果对象）');
{
    let mem = {};
    const keeper = IK.createKeeper({
        store: { get: () => mem, set: (v) => { mem = v; } },
        salt: 's',
        log: () => {},
    });
    const sd = {
        主角: {
            背包: {
                剑: {
                    品质: '优良', 类型: '单手剑', 数量: 1, 攻击: 62,
                    描述: '以寒铁与冰髓锻造的直剑。',
                    效果: { 寒髓锋刃: '[附加2级额外固定伤害] [常驻]' },
                },
            },
            装备: {}, 技能: {},
        },
    };
    mem = {
        items: {
            'bag:剑': {
                name: '剑', slot: 'weapon', quality: '优良', unique: false,
                type: '武器', base: { atk: 10 }, mods: [], effects: [], lex: [], parsed: true,
            },
        },
        seen: {},
    };
    keeper.reconcile(sd);
    const rec = mem.items['bag:剑'];
    eq(rec.type, '单手剑', '原词类型被同步');
    eq(rec.base.atk, 62, '卡面直接写的攻击被读取');
    eq(rec.lex.map(x => x.id).join(','), 'FLAT_DMG', '效果对象里的词条进入 lex');
    eq(rec.lex[0].lv, 2, '附加2级 → 2 级词条');
    eq(rec.businessOk, true, '直接攻击 + 效果对象通过业务校验');
}

/* ---------------------------------------------------------------- 7 */
group('[7] 卡面描述跟着战斗存档走（重进会话不掉描述）');
{
    const { installCombatLink, resetCombatLink, startBattleV7, cardsV7, finishBattleV7 } = await import('../core/combat_link.js');
    let saved = null;
    resetCombatLink();
    installCombatLink({
        loadV7: () => null,
        saveV7: (v) => { saved = v; },
        snapshot: () => ({
            hero: { name: '你', level: 4, attrs: { 力量: 10, 敏捷: 10, 体质: 10, 智力: 10, 精神: 10 } },
            pools: { hp: { cur: 500, max: 1000 }, mp: { cur: 100, max: 500 }, sp: { cur: 100, max: 500 } },
            skills: [{
                name: '领域展开!', power: 100, cost: { mp: 10 }, kind: 'atk',
                effectText: '［100%精神伤害］',
                desc: '以自身为圆心轰然铺开的复合魔法阵',
            }],
            items: [],
            party: [],
        }),
        commit: () => {},
        getPack: () => null,
    });
    const r = startBattleV7({ seed: 'item#7', enemies: [{ name: '木桩', level: 1 }] });
    ok(r.ok, '开战成功', r);
    const c = cardsV7().find(x => x.name === '领域展开!');
    ok(!!c, '卡池里能找到这个技能');
    eq(c.desc, '以自身为圆心轰然铺开的复合魔法阵', '卡面描述保留（不会退回「常规攻击」）');
    ok(!!saved, '战斗已落盘');
    const savedSkill = saved && ((saved.allies[0] || {}).skills || []).find(s => s.name === '领域展开!');
    ok(!!savedSkill && savedSkill.desc === c.desc, '落盘对象里也带着描述（刷新后不掉）', savedSkill);
    finishBattleV7({ silent: true });
    resetCombatLink();
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
