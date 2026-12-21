/**
 * test_combat_v7_link.mjs — 真实接线：角色快照 → v7 战斗 → 出牌 → 收战
 */
import {
    installCombatLink, resetCombatLink, startBattleV7, getBattleStateV7,
    cardsV7, playCardV7, stepAIV7, finishBattleV7, getV7Diag,
    startPendingBattleV7, startTestBattleV7, getBoard, isTestBattleV7,
} from '../core/combat_link.js';
import { setPendingEncounter, getPendingEncounter, clearPendingEncounter } from '../core/battle_signal.js';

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

const reloaded = JSON.parse(JSON.stringify(st));
installCombatLink({loadV7:()=>reloaded, snapshot:()=>snap});
const restored=getBattleStateV7();
ok(restored.order.length>0 && restored.order.every(f=>[...restored.allies,...restored.enemies].includes(f)),'重载后行动队列引用当前战斗的角色');
resetCombatLink();
console.log(`v7 接线：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 角色快照/装备/技能/队友 → 战斗 → 战报 全链路可走');
