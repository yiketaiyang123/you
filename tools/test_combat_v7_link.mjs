/**
 * test_combat_v7_link.mjs — 真实接线：角色快照 → v7 战斗 → 出牌 → 收战
 */
import {
    installCombatLink, resetCombatLink, startBattleV7, getBattleStateV7,
    cardsV7, playCardV7, stepAIV7, finishBattleV7, getV7Diag,
    startPendingBattleV7, startTestBattleV7, getBoard, isTestBattleV7, suggestAlly,
} from '../core/combat_link.js';
import { setPendingEncounter, getPendingEncounter, clearPendingEncounter, parseSignalBody } from '../core/battle_signal.js';
import { readPartyUnits } from '../core/party.js';
import { cardsOf, createFighter } from '../src/combat-v7.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

resetCombatLink();
let saved = null;
const snap = {
    hero: {
        name: '林言', level: 6,
        attrs: { 力量: 30, 敏捷: 20, 体质: 20, 智力: 15, 精神: 15 },
        equipAtk: 80, equipDef: 60, equipCheck: 8, equipEva: 3,
        equipLex: [{ id: 'FLAT_DMG', lv: 4 }],
    },
    pools: {
        hp: { cur: 1200, max: 1200 },
        mp: { cur: 200, max: 500 },
        sp: { cur: 100, max: 300 },
    },
    skills: [{
        name: '裂颅重击', slot: 'skill', quality: '稀有', type: '主动',
        base: { power: 300, cost: 10 },
        effectText: '［100%物理伤害］',
        target: '单体敌方', slotCost: 'attack',
    }],
    items: [],
    party: [{
        name: '塞西', level: 5, attrs: { 力量: 10, 敏捷: 15, 体质: 10, 智力: 20, 精神: 18 },
        hp: { cur: 800, max: 800 }, mp: { cur: 300, max: 300 },
        skills: [{ name: '火花', base: { power: 200 }, effectText: '［80%灼热伤害］', slotCost: 'attack', target: '单体敌方' }],
        equipLex: [{ id: 'CHECKUP_INT', lv: 3 }],
        '装备': {
            '霜纹戒指': { '名称': '霜纹戒指', '类型': '戒指', '品质': '稀有', '效果': '［获得3级抵抗+］' },
        },
    }],
    notes: {},
};
const r = installCombatLink({
    load: () => null,
    save: () => {},
    loadV7: () => null,
    saveV7: (v) => { saved = v; },
    snapshot: () => snap,
    commit: (allies) => { snap.committed = allies.length; },
    getPack: () => null,
});
ok(r.ok, '接线安装');
const start = startBattleV7({
    name: '霜谷',
    enemies: [{ name: '霜骨守卫', level: 5, attrs: { 力量: 20, 敏捷: 10, 体质: 15, 智力: 8, 精神: 8 }, hp: { max: 1200 } }],
});
ok(start.ok && getBattleStateV7(), '从角色快照开战', start);
const st = getBattleStateV7();
ok(st.allies.length === 2, '主角 + 卡内队友进入战斗', st.allies.map(x => x.name));
ok(st.allies[0].id === 'hero', '主角在第 0 位');
ok(st.allies[0].lex.some(x => x.id === 'FLAT_DMG'), '装备词条进入战斗');
ok(st.allies[1].lex.some(x => x.id === 'CHECKUP_INT') || st.allies[1].lex.some(x => x.id === 'RESIST_UP'), '队友装备/效果词条进入战斗', st.allies[1].lex);
const cards = cardsV7();
ok(cards.some(c => c.name === '裂颅重击'), '角色技能进入卡池', cards.map(c => c.name));
ok(cards.some(c => c.name === '普通攻击') && cards.some(c => c.name === '防御'), '基础攻/防补齐');
// 让 hero 成为当前行动者（AI 先走也能验证）
let guard = 0;
while (!st.over && st.activeId !== 'hero' && guard++ < 20) stepAIV7();
ok(st.activeId === 'hero' || st.over, '能推进到主角行动');
if (!st.over) {
    const atk = cards.find(c => c.name === '裂颅重击') || cards.find(c => c.kind === 'atk');
    const enemy = st.enemies.find(e => e.alive);
    const played = playCardV7(atk, [enemy.id]);
    ok(played.ok, '出牌成功', played);
    ok(played.state.beat > 0, '出牌推进结算');
}
const fin = finishBattleV7({ silent: true });
ok(fin.ok && fin.report, '收战产生战报', fin);
ok(snap.committed === 1, '收战只写主角生命', snap.committed);
ok(getV7Diag().active === false, '收战后清空进行中状态');

// 正文信号 → 交战牌 → 进入 v7 战斗
setPendingEncounter(
    { enemies: [{ name: '雪原游魂', level: 4, attrs: { 力量: 10, 敏捷: 12, 体质: 8, 智力: 14, 精神: 14 }, hp: { cur: 500, max: 500 } }] },
    '风雪中传来低吼。',
    { floor: 7, sendDate: 'D7' },
);
const fromSig = startPendingBattleV7();
ok(fromSig.ok && getBattleStateV7(), '从 BATTLE_SIGNAL 进入 v7 战斗', fromSig);
ok(getV7Diag().active === true, '信号开战留下活动状态');
ok(getBoard()?.floor === 7 && getBoard()?.sendDate === 'D7', '开战后战牌保留触发楼层锚点', getBoard());
ok(getPendingEncounter() === null, '开战后待战被清掉，避免旧信号复活');
finishBattleV7({ silent: true });
clearPendingEncounter();

// 设置页「直接进入测试对战」：不依赖 BATTLE_SIGNAL
const testBattle = startTestBattleV7();
ok(testBattle.ok && getBattleStateV7()?.test === true, '测试按钮生成真实测试遭遇');
const testFinish = finishBattleV7({ silent: true });
ok(testFinish.ok && testFinish.test === true && testFinish.queued === false, '测试遭遇收战不向正文回灌');

/* ---------- 测试战斗完全隔离（用户定：不读角色面板 / 不写 MVU / 不进战报 / 不动战牌 / 不落盘） ---------- */
const boardBefore = getBoard();
const savedBefore = saved;
const committedBefore = snap.committed;
const labHero = {
    id: 'hero', name: '摆阵主角', side: 'ally', level: 8,
    attrs: { str: 70, agi: 50, con: 50, int: 40, spi: 40 },
    hp: { cur: 3000, max: 3000 }, mp: { cur: 900, max: 900 }, sp: { cur: 500, max: 500 },
    atk: 200, def: 170, hit: 20, eva: 8, lex: [], skills: [], items: [],
};
const labMate = { ...labHero, id: 'ally:x', name: '摆阵队友' };
const labFoe = {
    id: 'enemy:y', name: '摆阵敌人', side: 'enemy', level: 6,
    attrs: { str: 35, agi: 20, con: 25, int: 12, spi: 12 },
    hp: { cur: 2000, max: 2000 }, atk: 130, def: 150, hit: 9, eva: 3, lex: [], skills: [], items: [],
};
const lab = startTestBattleV7({ name: '战斗测试', units: { hero: labHero, allies: [labHero, labMate], enemies: [labFoe] } });
ok(lab.ok, '战斗测试页给全单位时能开战', lab);
ok(isTestBattleV7() && getBattleStateV7().test === true, '标记为测试战斗');
ok(getBattleStateV7().allies.length === 2, '用的是测试页的 2 个我方，不是角色面板', getBattleStateV7().allies.map(x => x.name));
ok(getBattleStateV7().allies[0].name === '摆阵主角', '主角来自测试页');
ok(getBoard() === boardBefore, '测试战斗不动正文战牌');
ok(saved === savedBefore, '测试战斗不落盘');
const blocked = startBattleV7({ enemies: [{ name: '不该开', level: 3 }] });
ok(!blocked.ok && blocked.reason === 'in-test', '测试战斗进行中挡住真实开战', blocked);
const labFin = finishBattleV7({ silent: true });
ok(labFin.ok && labFin.test === true && labFin.queued === false, '测试收战不向正文回灌');
ok(snap.committed === committedBefore, '测试收战不写回 MVU', snap.committed);
ok(getBoard() === boardBefore, '测试收战后正文战牌原样不动');
ok(saved === savedBefore, '测试收战不落盘');
ok(getV7Diag().active === false, '测试收战后清空进行中状态');
resetCombatLink();

/* ---------- 临时友方（BATTLE_SIGNAL.friends）：装备/MP/SP/面板数值原样进入战斗 ---------- */
{
    const weapon = { 名称: '霜纹骨刀', 品质: '稀有', 类型: '单手剑', 标签: ['敏捷'], 效果: ['［攻击：160］'], 元素: 'Ⅲ风 Ⅲ水 Ⅱ风', 描述: '霜纹骨刀。' };
    const armor = { 名称: '冻土骨甲', 品质: '优良', 类型: '重甲', 标签: ['体质'], 效果: ['［防御：60］［HP：+320］'], 元素: 'Ⅱ土 Ⅰ土', 描述: '冻土骨甲。' };
    const trinket = { 名称: '寒纹指环', 品质: '史诗', 类型: '戒指', 标签: ['精神'], 效果: ['［精神检定：+3］'], 元素: 'Ⅳ冥 Ⅲ水 Ⅳ冥 Ⅲ风', 描述: '寒纹指环。' };

    // 1) 纯函数：suggestAlly 合并 equipment/equip，保留资源与面板数值（含 0）
    const friendUnit = {
        name: '游侠凯', level: 5, attrs: { str: 20, agi: 25, con: 18, int: 10, spi: 12 },
        hp: { cur: 777, max: 999 }, mp: { cur: 222, max: 333 }, sp: { cur: 444, max: 555 },
        atk: 123, def: 77, hit: 9, eva: 6,
        equipment: [weapon, armor, trinket], equip: [weapon, armor, trinket],
        skills: [], items: [], lex: [],
    };
    const sa = suggestAlly(friendUnit);
    ok(sa.equip.length === 3, 'suggestAlly：equipment/equip 合并去重 → 3 件', sa.equip.length);
    ok(sa.mp && sa.mp.cur === 222 && sa.mp.max === 333, 'suggestAlly：MP 保留 {cur,max}', sa.mp);
    ok(sa.sp && sa.sp.cur === 444 && sa.sp.max === 555, 'suggestAlly：SP 保留 {cur,max}', sa.sp);
    ok(sa.hp.cur === 777 && sa.hp.max === 999, 'suggestAlly：HP 原值保留', sa.hp);
    ok(sa.atk === 123 && sa.def === 77 && sa.hit === 9 && sa.eva === 6, 'suggestAlly：atk/def/hit/eva 不被默认值覆盖', sa);
    const zero = suggestAlly({ ...friendUnit, atk: 0, def: 0, hit: 0, eva: 0 });
    ok(zero.atk === 0 && zero.def === 0 && zero.hit === 0 && zero.eva === 0, 'suggestAlly：显式 0 不被默认值覆盖', { atk: zero.atk, def: zero.def, hit: zero.hit, eva: zero.eva });
    const onlyEquipment = suggestAlly({ name: '只带equipment', level: 5, equipment: [weapon] });
    ok(onlyEquipment.equip.length === 1 && onlyEquipment.equip[0] === weapon, 'suggestAlly：只带 equipment 也收', onlyEquipment.equip.length);
    const bare = suggestAlly({ name: '路人', level: 5 });
    ok(bare.atk > 0 && bare.def > 0 && bare.hp.max > 0 && bare.mp === undefined && bare.sp === undefined, 'suggestAlly：只有名字/等级时仍走层级默认值', bare);

    // 2) 真实信号 → setPendingEncounter → startPendingBattleV7：临时友方完整进入战斗
    installCombatLink({
        load: () => null, save: () => {}, loadV7: () => null, saveV7: () => {},
        snapshot: () => snap, commit: () => {}, getPack: () => null,
    });
    const foeSkill = { 名称: '断骨寒斩', 品质: '稀有', 类型: '主动', 消耗: '［攻击：200 SP］', 标签: ['敏捷', '单体敌方', '核心功能：伤害', '威力：360'], 效果: ['对［单体敌方］造成［100%锐风伤害］'], 元素: 'Ⅲ风 Ⅱ风 Ⅲ水', 描述: '骨刃贴地斜挑。' };
    const friendSkill = { 名称: '回风护幕', 品质: '优良', 类型: '主动', 消耗: '［动作：120 MP］', 标签: ['敏捷', '全体友方', '核心功能：增益'], 效果: ['基础词条：［Ⅱ招架］'], 元素: 'Ⅱ风 Ⅱ风', 描述: '回风护住队友。' };
    const r = parseSignalBody(JSON.stringify({
        foes: [{
            name: '霜骸守卫', level: 5, count: 1,
            属性: { 力量: 5, 敏捷: 4, 体质: 5, 智力: 3, 精神: 3 }, 资源: { HP: 1200, MP: 500, SP: 700 },
            技能: [foeSkill], 装备: [weapon, armor, trinket], 道具: [],
        }],
        friends: [{
            name: '游侠凯', level: 5,
            属性: { 力量: 20, 敏捷: 25, 体质: 18, 智力: 10, 精神: 12 }, 资源: { HP: 777, MP: 222, SP: 444 },
            技能: [friendSkill], 装备: [weapon, armor, trinket], 道具: [],
        }],
    }));
    ok(r.ok && r.allies.length === 1, '带 friends 的信号解析成功', r.errors);
    setPendingEncounter(r, '风雪里有人搭手。', { floor: 8, sendDate: 'D8' });
    const sigStart = startPendingBattleV7({ seed: 'friend-input' });
    ok(sigStart.ok && getBattleStateV7(), '从带临时友方的信号开战', sigStart);
    const sst = getBattleStateV7();
    const heroNow = sst.allies.find(a => a.id === 'hero');
    ok(heroNow && heroNow.hp.max === 1200, '主角路径不变：HP 来自快照 pools', heroNow && heroNow.hp);
    ok(sst.allies.some(a => a.name === '塞西'), '常规队友（卡内）路径不被改坏', sst.allies.map(a => a.name));
    const friend = sst.allies.find(a => a.name === '游侠凯');
    ok(!!friend, '临时友方进入我方', sst.allies.map(a => a.name));
    ok(friend.fromAI === true && friend.fromCard === false, '临时友方标记保留', { fromAI: friend.fromAI, fromCard: friend.fromCard });
    ok(friend.hp.cur === 777 && friend.hp.max === 777, '临时友方 HP 保留', friend.hp);
    ok(friend.mp && friend.mp.cur === 222 && friend.mp.max === 222, '临时友方 MP 保留', friend.mp);
    ok(friend.sp && friend.sp.cur === 444 && friend.sp.max === 444, '临时友方 SP 保留', friend.sp);
    ok(friend.atk === 160 && friend.def === 60 && friend.hit === 3 && friend.eva === 0, '临时友方 atk/def/hit/eva 保留（含 0）', { atk: friend.atk, def: friend.def, hit: friend.hit, eva: friend.eva });
    ok(friend.equip.length === 3, '临时友方装备保留（信号字段 equipment）', friend.equip.length);
    ok(friend.equip.every(e => e.resolvedEffect && e.resolvedEffect.valid === true), '临时友方装备元素解析有效', friend.equip.map(e => e.resolvedEffect && e.resolvedEffect.error));
    ok(friend.equip.some(e => e.resolvedEffect.carrier === 'armor'), '临时友方防具载体为 armor', friend.equip.map(e => e.resolvedEffect.carrier));
    ok(friend.equip.some(e => e.bonus && e.bonus.hp === 320), '临时友方防具的 HP+ 基础随装备进入战斗者（bonus.hp=320）', friend.equip.map(e => e.bonus));
    const friendCards = cardsOf(friend);
    ok(friendCards.some(c => c.name === '回风护幕' && c.resolvedEffect && c.resolvedEffect.valid === true), '临时友方新协议技能进卡池并解析', friendCards.map(c => c.name));
    const foe = sst.enemies[0];
    ok(foe && foe.atk === 160 && foe.def === 60 && foe.hit === 3, '敌人装备基础值仍进入面板', { atk: foe && foe.atk, def: foe && foe.def, hit: foe && foe.hit });
    ok(foe.equip.length === 3 && foe.equip.every(e => e.resolvedEffect && e.resolvedEffect.valid === true), '敌人装备元素解析有效', foe.equip.map(e => e.resolvedEffect && e.resolvedEffect.error));
    ok(cardsOf(foe).some(c => c.name === '断骨寒斩' && c.resolvedEffect && c.resolvedEffect.valid === true), '敌人新协议技能进卡池并解析');
    const sigFin = finishBattleV7({ silent: true });
    ok(sigFin.ok, '带临时友方的战斗可正常收战');
    clearPendingEncounter();

    // 3) 常规队友（MVU 队伍容器 → readPartyUnits）：新协议装备的基础值/标签/元素不丢
    const partyUnits = readPartyUnits({
        主角: {
            姓名: '主角', 生命值: { 当前: 1000, 上限: 1000 },
            属性: { 力量: 10, 敏捷: 10, 体质: 10, 智力: 10, 精神: 10 },
            队伍: {
                塞西: {
                    姓名: '塞西', 等级: 5,
                    生命值: { 当前: 800, 上限: 800 }, 法力值: { 当前: 300, 上限: 300 }, 体力值: { 当前: 200, 上限: 200 },
                    属性: { 力量: 10, 敏捷: 15, 体质: 10, 智力: 20, 精神: 18 },
                    装备: { 霜纹骨刀: weapon, 冻土骨甲: armor, 寒纹指环: trinket },
                },
            },
        },
    }, null, {});
    const member = partyUnits.find(u => u.name === '塞西');
    ok(!!member, 'readPartyUnits 读到卡内队友');
    ok(member.atk === 160 && member.def === 60 && member.hit === 3, '卡内队友装备基础值从效果行读出（攻/防/检定）', { atk: member.atk, def: member.def, hit: member.hit });
    const armorCard = member.equip.find(e => e.name === '冻土骨甲');
    ok(armorCard && armorCard.tags && armorCard.tags.includes('体质'), '卡内队友装备保留标签（属性校验不被绕过）', armorCard && armorCard.tags);
    ok(armorCard && armorCard.base && armorCard.base.def === 60 && armorCard.bonus && armorCard.bonus.hp === 320, '卡内队友装备卡带 base.def / bonus.hp', armorCard && { base: armorCard.base, bonus: armorCard.bonus });
    const memberFighter = createFighter({
        id: member.id, name: member.name, attrs: member.attrs, level: member.level,
        hp: member.hp, mp: member.mp, sp: member.sp, skills: member.skills, equip: member.equip, items: member.items,
    });
    ok(memberFighter.equip.length === 3 && memberFighter.equip.every(e => e.resolvedEffect && e.resolvedEffect.valid === true), '卡内队友装备元素解析有效', memberFighter.equip.map(e => [e.name, e.resolvedEffect && e.resolvedEffect.valid]));
    const mArmor = memberFighter.equip.find(e => e.name === '冻土骨甲');
    ok(mArmor && mArmor.resolvedEffect.carrier === 'armor' && mArmor.resolvedEffect.attribute === '体质', '卡内队友防具载体/关联属性正确', mArmor && [mArmor.resolvedEffect.carrier, mArmor.resolvedEffect.attribute]);
}
resetCombatLink();

const reloaded = JSON.parse(JSON.stringify(st));
installCombatLink({loadV7:()=>reloaded, snapshot:()=>snap});
const restored=getBattleStateV7();
ok(restored.order.length>0 && restored.order.every(f=>[...restored.allies,...restored.enemies].includes(f)),'重载后行动队列引用当前战斗的角色');
resetCombatLink();
console.log(`v7 接线：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 角色快照/装备/技能/队友 → 战斗 → 战报 全链路可走');
