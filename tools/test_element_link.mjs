/**
 * tools/test_element_link.mjs
 * 数据接线：角色快照 / 队友装备 / 消耗品 → 元素解析 → v7 战斗。
 */
import assert from 'node:assert/strict';
import ItemKeeper from '../src/item-keeper.js';
import V7 from '../src/combat-v7.js';
import { readPartyUnits } from '../core/party.js';
import {
    installCombatLink, resetCombatLink, startBattleV7, getBattleStateV7, cardsV7, finishBattleV7,
} from '../core/combat_link.js';

const ok = (cond, msg) => assert.ok(cond, msg);
const eq = (a, b, msg) => assert.deepEqual(a, b, msg);

/* ---------- [1] 背包里的元素消耗品 → 战斗动作卡 ---------- */
{
    const sd = {
        主角: {
            生命值: { 当前: 100, 上限: { _基础: 1000, 额外: 0 } },
            法力值: { 当前: 0, 上限: { _基础: 500, 额外: 0 } },
            背包: {
                火符: { 品质: '优良', 类型: '消耗品', 数量: 2, 元素: 'Ⅱ火 Ⅱ火', 标签: ['力量', '单体敌方', '核心功能：减益'], 效果: '元素：Ⅱ火 Ⅱ火' },
                旧地图: { 品质: '普通', 类型: '消耗品', 数量: 1, 描述: '标注了一条密道' },
            },
            装备: {}, 技能: {},
        },
    };
    const cards = ItemKeeper.consumableCards(sd, {});
    const fire = cards.find(c => c.name === '火符');
    ok(fire, '元素消耗品进入卡池');
    eq(fire.uses, 2);
    eq(fire.item, true);
    eq(fire.quality, '优良');
    eq(fire.elements, 'Ⅱ火 Ⅱ火');
    ok(!cards.some(c => c.name === '旧地图'), '没有数值也没有元素的叙事道具仍不进卡池');
    const f = V7.createFighter({
        id: 'hero', name: '测试者', attrs: { str: 10, agi: 10, con: 10, int: 10, spi: 10 },
        items: cards,
    });
    const card = V7.cardsOf(f).find(c => c.name === '火符');
    ok(card, 'createFighter 后卡池能看到火符');
    eq(card.resolvedEffect.valid, true);
    eq(card.resolvedEffect.carrier, 'consumable');
    eq(card.resolvedEffect.effectChain.every(e => e.numbers.directDamage === 0), true);
}

/* ---------- [2] 队友：技能元素、装备元素、消耗品元素都要带进战斗模型 ---------- */
{
    const sd = {
        主角: {
            姓名: '主角',
            生命值: { 当前: 1000, 上限: 1000 },
            属性: { 力量: 10, 敏捷: 10, 体质: 10, 智力: 10, 精神: 10 },
            队伍: {
                塞西: {
                    姓名: '塞西', 等级: 5,
                    生命值: { 当前: 800, 上限: 800 },
                    法力值: { 当前: 300, 上限: 300 },
                    属性: { 力量: 10, 敏捷: 15, 体质: 10, 智力: 20, 精神: 18 },
                    技能: {
                        霜暴: {
                            品质: '稀有', 类型: '主动', 元素: 'Ⅲ风 Ⅲ水 Ⅲ水',
                            标签: ['敏捷', '3名敌方', '核心功能：伤害'],
                            效果: '对3名敌方造成100%冰冷伤害\n元素：Ⅲ风 Ⅲ水 Ⅲ水',
                        },
                    },
                    装备: {
                        霜杖: {
                            名称: '霜杖', 类型: '武器', 品质: '史诗',
                            元素: 'Ⅳ水 Ⅳ水 Ⅳ水 Ⅳ水',
                            效果: '元素：Ⅳ水 Ⅳ水 Ⅳ水 Ⅳ水',
                        },
                    },
                    背包: {
                        火符: { 品质: '优良', 类型: '消耗品', 数量: 2, 元素: 'Ⅱ火 Ⅱ火', 标签: ['力量', '单体敌方', '核心功能：减益'] },
                    },
                },
            },
        },
    };
    const units = readPartyUnits(sd, null, {});
    const ally = units.find(u => u.name === '塞西');
    ok(ally, '读到队友塞西', units.map(u => u.name));
    eq(ally.skills[0].elements, 'Ⅲ风 Ⅲ水 Ⅲ水');
    eq(ally.skills[0].fields && ally.skills[0].fields['元素'], 'Ⅲ风 Ⅲ水 Ⅲ水');
    eq(ally.equip[0].name, '霜杖');
    eq(ally.equip[0].elements, 'Ⅳ水 Ⅳ水 Ⅳ水 Ⅳ水');
    eq(ally.items[0].elements, 'Ⅱ火 Ⅱ火');
    // 队友单位的元素装备编译成常驻触发器
    const f = V7.createFighter({
        id: ally.id, name: ally.name, attrs: ally.attrs, level: ally.level,
        hp: ally.hp, mp: ally.mp, skills: ally.skills, equip: ally.equip, items: ally.items,
    });
    const skillCard = V7.cardsOf(f).find(c => c.name === '霜暴');
    ok(skillCard && skillCard.resolvedEffect.valid, '队友技能解析成功');
    eq(skillCard.resolvedEffect.effectChain[1].name, '霜暴回廊');
    eq(f.equip[0].resolvedEffect.carrier, 'weapon');
    const triggers = f.elementTriggers.onHit.map(t => t.sourceName);
    ok(triggers.includes('霜杖'), '队友武器元素效果编译为命中触发');
    const itemCard = V7.cardsOf(f).find(c => c.name === '火符');
    ok(itemCard && itemCard.resolvedEffect.valid, '队友元素消耗品解析成功');
}

/* ---------- [3] 战斗接线：主角技能/装备的元素数据穿过快照并落盘 ---------- */
{
    resetCombatLink();
    let saved = null;
    const snap = {
        hero: {
            name: '林言', level: 6,
            attrs: { 力量: 20, 敏捷: 30, 体质: 20, 智力: 15, 精神: 15 },
            equipAtk: 50, equipDef: 40, equipCheck: 8, equipEva: 2,
            equipLex: [],
        },
        pools: { hp: { cur: 2000, max: 2000 }, mp: { cur: 500, max: 500 }, sp: { cur: 300, max: 300 } },
        skills: [{
            name: '霜暴', quality: '稀有', type: '主动', slot: 'skill', slotCost: 'attack',
            power: 100, target: '3名敌方', effectText: '对3名敌方造成100%冰冷伤害\n元素：Ⅲ风 Ⅲ水 Ⅲ水',
            tags: ['敏捷', '3名敌方', '核心功能：伤害'],
        }],
        equip: [{
            name: '霜刃', slot: 'weapon', type: '武器', quality: '史诗',
            elements: 'Ⅳ风 Ⅳ水 Ⅲ水 Ⅲ水',
        }],
        items: [],
        party: [],
    };
    const r = installCombatLink({
        load: () => null, save: () => {},
        loadV7: () => null, saveV7: (v) => { saved = v; },
        snapshot: () => snap, commit: () => {}, getPack: () => null,
    });
    ok(r.ok, '战斗接线安装');
    const start = startBattleV7({
        name: '元素遭遇',
        enemies: [{ name: '测试守卫', level: 5, attrs: { 力量: 20, 敏捷: 10, 体质: 15, 智力: 8, 精神: 8 }, hp: { cur: 5000, max: 5000 } }],
    });
    ok(start.ok, '从快照开战', start);
    const st = getBattleStateV7();
    const hero = st.allies.find(a => a.id === 'hero');
    ok(hero, '主角在队伍里');
    eq(hero.equip.length, 1);
    ok(hero.equip[0].resolvedEffect && hero.equip[0].resolvedEffect.valid, '主角装备元素解析成功');
    eq(hero.equip[0].resolvedEffect.carrier, 'weapon');
    const card = cardsV7().find(c => c.name === '霜暴');
    ok(card && card.resolvedEffect && card.resolvedEffect.valid, '主角技能进入卡池并解析');
    eq(card.resolvedEffect.effectChain[1].name, '霜暴回廊');
    eq(card.resolvedEffect.effectChain[0].numbers.directDamage, 83);
    ok(hero.elementTriggers.onHit.length > 0, '主角武器编译为常驻触发');
    ok(saved && saved.allies[0].skills.some(s => s.resolvedEffect && s.resolvedEffect.effectChain[1].name === '霜暴回廊'), '解析结果随战斗存档落盘');
    // 落盘 JSON 往返仍保留解析结果
    const restored = JSON.parse(JSON.stringify(saved));
    const restoredCard = V7.cardsOf(restored.allies[0]).find(c => c.name === '霜暴');
    eq(restoredCard.resolvedEffect.effectChain[1].name, '霜暴回廊');
    const fin = finishBattleV7({ silent: true });
    ok(fin.ok, '收战');
    resetCombatLink();
}

console.log('元素数据接线测试通过：背包/队友/主角快照的元素数据全部进入解析与战斗存档');
