/**
 * tools/test_element_protocol_parse.mjs
 * 新协议技能输入适配纵切验收：
 *   纯文本块 / MVU 结构化记录 → src/element_protocol_parse.js 纯适配
 *   → core/party.js readSkills / skillFields 实际接入
 *   → combat-v7 createFighter / cardsOf / playCard 真实元素效果与动作基础词条
 *   非法输入 / 生产技能明确失败或排除；旧卡仍走旧路径。
 */
import assert from 'node:assert/strict';
import {
    adaptElementSkill, parseSkillText, ELEMENT_PROTOCOL_VERSION, PROTOCOL_TAG,
} from '../src/element_protocol_parse.js';
import { readSkills, readSkillsReport, skillFields } from '../core/party.js';
import { readPartyUnits } from '../core/party.js';
import { parseBattleSignal } from '../core/battle_signal.js';
import {
    createBattle, createFighter, cardsOf, playCard, actionAffix, findFighter,
} from '../src/combat-v7.js';

const ok = (cond, msg, detail) => assert.ok(cond, msg + (detail === undefined ? '' : ' → ' + JSON.stringify(detail)));
const eq = (a, b, msg) => assert.deepEqual(a, b, msg);
let passed = 0;
function pass(msg) { passed++; console.log('  ✓ ' + msg); }

/* ============================ 夹具 ============================ */

const ATTACK_TEXT = `[主动攻击技能 · 稀有 3 槽位]
霜刃回响
品质：稀有
类型：主动
消耗：［攻击：260 SP］
标签：［敏捷］［3名敌方］［核心功能：伤害］［威力：320］
效果：
对［3名敌方］造成［100%冰冷伤害］
元素：Ⅲ风 Ⅲ水 Ⅲ水
描述：剑锋贴着小臂回旋，刃口在格挡的姿势里又送出一记刺击。`;

const ACTION_TEXT = `[主动动作技能 · 稀有 3 槽位]
霜潮布阵
品质：稀有
类型：主动
消耗：［动作：260 MP］
标签：［智力］［3名敌方］［核心功能：控制］
效果：
基础词条：［Ⅲ预攻］
元素：Ⅲ水 Ⅲ水 Ⅱ冥
描述：霜潮在脚边铺开，冰晶沿着地面向敌人蔓延。`;

const HEAL_ACTION_TEXT = `品质：优良
类型：主动
消耗：［动作：150 MP］
标签：［智力］［单体友方］［核心功能：治疗］
效果：
基础词条：［Ⅰ治疗］
元素：Ⅱ水 Ⅱ水
描述：水汽凝成薄雾，敷在伤口上。`;

const PASSIVE_TEXT = `磐石之息
品质：稀有
类型：被动
标签：［智力］［自身］
效果：
元素：Ⅲ水 Ⅲ水 Ⅲ水
描述：呼吸沉下去的时候，身上的水纹会慢慢亮起来。`;

const ACTION_OBJ = {
    品质: '稀有', 类型: '主动', 消耗: '［动作：260 MP］',
    标签: ['智力', '3名敌方', '核心功能：控制'],
    效果: ['基础词条：［Ⅲ预攻］', '元素：Ⅲ水 Ⅲ水 Ⅱ冥'],
    描述: '霜潮在脚边铺开，冰晶沿着地面向敌人蔓延。',
};

const OLD_SKILL = {
    品质: '稀有', 类型: '主动', 消耗: '攻击: 100 MP',
    标签: ['力量', '单体敌方', '伤害', '威力: 180'],
    效果: ['［单体敌方］［命中时］［100%物理伤害］', '［自身］［行动时］［获得2级坚固］［持续2回合］'],
    描述: '旧协议词缀技能。',
};

function mkEnemy(i, extra = {}) {
    return {
        id: 'e' + i, name: '敌' + i,
        attrs: { str: 1, agi: 1, con: 1, int: 1, spi: 1 },
        hp: { cur: 500000, max: 500000 }, eva: 0, hit: 0, def: 0,
        ...extra,
    };
}
function mkFighter(skills, extra = {}) {
    return {
        id: 'hero', name: '测试者',
        attrs: { str: 100, agi: 1000, con: 100, int: 999, spi: 999 },
        hp: { cur: 500000, max: 500000 },
        mp: { cur: 1000, max: 1000 }, sp: { cur: 1000, max: 1000 },
        hit: 1000, eva: 0, skills, ...extra,
    };
}
const clone = (v) => JSON.parse(JSON.stringify(v));

/* ============================ [1] 纯文本 / 结构化记录 → 卡形 ============================ */
console.log('[1] 新协议技能记录 → 结构化卡');
{
    eq(ELEMENT_PROTOCOL_VERSION, '2026-12-20');
    const parsedBlock = parseSkillText(ATTACK_TEXT);
    eq(parsedBlock.name, '霜刃回响', '文本块读到技能名');
    eq(parsedBlock.quality, '稀有', '文本块读到品质');
    eq(parsedBlock.type, '主动', '文本块读到类型');
    eq(parsedBlock.elements, 'Ⅲ风 Ⅲ水 Ⅲ水', '文本块读到元素原文');
    ok(parsedBlock.effect.some(l => l.includes('100%冰冷伤害')), '文本块读到基础倍率原文');

    const r = adaptElementSkill(ATTACK_TEXT);
    ok(r.recognized && r.ok && r.status === 'ok', '完整攻击技能解析成功', r);
    eq(r.protocol, PROTOCOL_TAG);
    const card = r.card;
    eq(card.name, '霜刃回响');
    eq(card.kind, 'atk');
    eq(card.quality, '稀有');
    eq(card.cost, { mp: 0, sp: 260 });
    eq(card.power, 320);
    eq(card.attr, 'agi');
    eq(card.attribute, '敏捷');
    eq(card.target, '3名敌方');
    eq(card.coreFunction, '伤害');
    eq(card.elements, 'Ⅲ风 Ⅲ水 Ⅲ水');
    eq(card.elementList.map(e => [e.key, e.level]), [['风', 3], ['水', 3], ['水', 3]]);
    ok(card.baseMultiplierText === '对［3名敌方］造成［100%冰冷伤害］', '基础倍率原文原样保留', card.baseMultiplierText);
    eq(card.desc, '剑锋贴着小臂回旋，刃口在格挡的姿势里又送出一记刺击。');
    ok(card.tags.includes('核心功能：伤害') && card.tags.includes('威力：320'), '标签拆分为真实标签项');
    ok(!('resolvedEffect' in card), '适配层不预生成效果链（交给 element_resolver/combat-v7）');
    pass('完整协议攻击文本 → atk + 真实消耗/威力/目标/属性/元素/倍率原文');

    const objAttack = {
        名称: '霜刃回响', 品质: '稀有', 类型: '主动', 消耗: '［攻击：260 SP］',
        标签: ['敏捷', '3名敌方', '核心功能：伤害', '威力：320'],
        效果: ['对［3名敌方］造成［100%冰冷伤害］', '元素：Ⅲ风 Ⅲ水 Ⅲ水'],
        描述: '结构化记录。',
    };
    const r2 = adaptElementSkill(objAttack);
    ok(r2.ok, 'MVU 结构化同类键解析成功', r2);
    eq(r2.card.kind, 'atk');
    eq(r2.card.cost, { mp: 0, sp: 260 });
    eq(r2.card.power, 320);
    eq(r2.card.target, '3名敌方');
    eq(r2.card.elements, 'Ⅲ风 Ⅲ水 Ⅲ水');
    pass('结构化 MVU 同类键 → 等价卡形');
}

/* ============================ [2] 动作技能基础词条 ============================ */
console.log('[2] 动作技能：唯一基础词条 + 目标合法');
{
    const r = adaptElementSkill(ACTION_TEXT);
    ok(r.ok && r.status === 'ok', '动作技能解析成功', r);
    const card = r.card;
    eq(card.kind, 'act');
    eq(card.cost, { mp: 260, sp: 0 });
    eq(card.power, undefined);
    eq(card.target, '3名敌方');
    eq(card.attr, 'int');
    eq(card.coreFunction, '控制');
    eq(card.elements, 'Ⅲ水 Ⅲ水 Ⅱ冥');
    eq(card.basicAffixText, '［Ⅲ预攻］', '基础词条文本原样保留');
    eq(card.basicAffix, '［Ⅲ预攻］', '引擎 actionAffix 可直接读取');
    const affix = actionAffix(card);
    ok(affix && !affix.error && affix.name === '预攻' && affix.lv === 3, '引擎 actionAffix 识别动作基础词条', affix);
    pass('动作文本 → act + 唯一基础词条（引擎 actionAffix 识别）');

    const heal = adaptElementSkill(HEAL_ACTION_TEXT);
    ok(heal.ok, '治疗动作技能解析成功', heal);
    eq(heal.card.kind, 'act');
    eq(heal.card.target, '单体友方');
    eq(heal.card.basicAffixText, '［Ⅰ治疗］');
    const healAffix = actionAffix(heal.card);
    ok(healAffix && !healAffix.error && healAffix.name === '治疗' && healAffix.lv === 1, '治疗基础词条被识别', healAffix);
    pass('［Ⅰ治疗］+ 单体友方 → act 且基础词条合法');

    const passive = adaptElementSkill(PASSIVE_TEXT);
    ok(passive.ok, '被动技能解析成功', passive);
    eq(passive.card.name, '磐石之息');
    eq(passive.card.kind, 'passive');
    eq(passive.card.passive, true);
    eq(passive.card.elements, 'Ⅲ水 Ⅲ水 Ⅲ水');
    const pf = createFighter(mkFighter([passive.card], { id: 'hero-passive' }));
    ok(pf.passiveSkills.some(s => s.name === '磐石之息'), '被动卡随 createFighter 进入 passiveSkills');
    ok(!cardsOf(pf).some(c => c.name === '磐石之息'), '被动卡不占主动手牌槽');
    ok(pf.passiveSkills[0].resolvedEffect && pf.passiveSkills[0].resolvedEffect.valid, '被动元素效果被引擎解析');
    pass('被动技能 → passive（无消耗/威力/核心功能要求）且进入引擎被动槽');
}

/* ============================ [3] 非法输入：明确失败，不静默伪造 ============================ */
console.log('[3] 非法输入明确失败原因');
{
    const missing = adaptElementSkill(ATTACK_TEXT.replace(/^元素：.*\n?/m, ''));
    eq(missing.status, 'invalid', '缺元素行判非法');
    eq(missing.code, 'MISSING_ELEMENTS');
    ok(/元素/.test(missing.message), '缺元素原因可读');
    eq(missing.card, null);
    pass('缺元素 → MISSING_ELEMENTS');

    const wrongAttr = adaptElementSkill(ATTACK_TEXT.replace('［敏捷］', '［智力］'));
    eq(wrongAttr.status, 'invalid', '首元素与关联属性不符判非法');
    eq(wrongAttr.code, 'FIRST_ELEMENT_MISMATCH');
    ok(/首元素/.test(wrongAttr.message));
    pass('错首属性 → FIRST_ELEMENT_MISMATCH');

    const overLevel = adaptElementSkill(ATTACK_TEXT
        .replace('品质：稀有', '品质：优良')
        .replace('元素：Ⅲ风 Ⅲ水 Ⅲ水', '元素：Ⅲ风 Ⅲ水'));
    eq(overLevel.status, 'invalid', '元素等级超过品质上限判非法');
    eq(overLevel.code, 'ELEMENT_LEVEL_EXCEEDS_QUALITY');
    ok(/品质上限/.test(overLevel.message));
    pass('等级超品质 → ELEMENT_LEVEL_EXCEEDS_QUALITY');

    const slotMismatch = adaptElementSkill(ATTACK_TEXT.replace('元素：Ⅲ风 Ⅲ水 Ⅲ水', '元素：Ⅲ风 Ⅱ水'));
    eq(slotMismatch.status, 'invalid', '元素数量不等于品质槽位判非法');
    eq(slotMismatch.code, 'SLOT_COUNT_MISMATCH');
    pass('槽位数量不符 → SLOT_COUNT_MISMATCH');

    const actNoAffix = adaptElementSkill(ACTION_TEXT.replace(/^基础词条：.*\n?/m, ''));
    eq(actNoAffix.status, 'invalid', '动作缺基础词条判非法');
    eq(actNoAffix.code, 'ACTION_MISSING_AFFIX');
    pass('动作缺基础词条 → ACTION_MISSING_AFFIX');

    const actManyAffix = adaptElementSkill(ACTION_TEXT.replace(
        '基础词条：［Ⅲ预攻］',
        '基础词条：［Ⅲ预攻］\n基础词条：［Ⅰ治疗］',
    ));
    eq(actManyAffix.status, 'invalid', '动作写多条基础词条判非法');
    eq(actManyAffix.code, 'ACTION_MULTIPLE_AFFIX');
    pass('动作写多条基础词条 → ACTION_MULTIPLE_AFFIX');

    const actBadAffix = adaptElementSkill(ACTION_TEXT.replace('基础词条：［Ⅲ预攻］', '基础词条：［Ⅶ预攻］'));
    eq(actBadAffix.status, 'invalid', '非法基础词条等级判非法');
    eq(actBadAffix.code, 'ACTION_INVALID_AFFIX');
    pass('动作无法识别的基础词条 → 明确失败');

    const normalAttackAsAction = adaptElementSkill(ATTACK_TEXT.replace(
        '消耗：［攻击：260 SP］', '消耗：［动作：260 MP］',
    ));
    eq(normalAttackAsAction.status, 'invalid', '普通攻击写成动作判非法');
    eq(normalAttackAsAction.code, 'ACTION_DAMAGE_NOT_ALLOWED');
    ok(/普通攻击不能写成动作|不得写威力/.test(normalAttackAsAction.message));
    pass('普通攻击写成动作 → ACTION_DAMAGE_NOT_ALLOWED');

    const friendlyAttack = adaptElementSkill(ATTACK_TEXT
        .replace('［3名敌方］', '［全体友方］')
        .replace('对［3名敌方］', '对［全体友方］'));
    eq(friendlyAttack.status, 'invalid', '攻击技能目标写友方判非法');
    eq(friendlyAttack.code, 'ATTACK_TARGET_MUST_BE_ENEMY');
    pass('攻击技能非敌方目标 → ATTACK_TARGET_MUST_BE_ENEMY');

    const prodType = adaptElementSkill(`[生产技能 · 稀有]
霜脊终铸术
品质：稀有
类型：生产
标签：［生产］［锻造］［部位：武器］
描述：控温锤法。`);
    eq(prodType.status, 'excluded', '类型生产被排除');
    eq(prodType.code, 'PRODUCTION_SKILL');
    ok(/生产技能/.test(prodType.message));
    pass('类型：生产 → 排除（PRODUCTION_SKILL）');

    const prodMixed = adaptElementSkill(ACTION_TEXT.replace(
        '标签：［智力］［3名敌方］［核心功能：控制］',
        '标签：［生产］［锻造］［智力］［3名敌方］［核心功能：控制］',
    ));
    eq(prodMixed.status, 'excluded', '生产双标签即使误写成战斗技能也被排除');
    eq(prodMixed.code, 'PRODUCTION_SKILL');
    pass('生产双标签误分类 → 排除（不进战斗牌池）');

    const old = adaptElementSkill(OLD_SKILL);
    eq(old.recognized, false, '旧词缀技能不认作新协议');
    eq(old.status, 'unrecognized');
    pass('旧卡 → unrecognized（继续走原路径）');
}

/* ============================ [4] readSkills / readPartyUnits 实际接入 ============================ */
console.log('[4] readSkills / 卡内队友实际使用新适配');
let ally = null;
{
    const missingSkill = {
        品质: '稀有', 类型: '主动', 消耗: '［攻击：260 SP］',
        标签: ['敏捷', '3名敌方', '核心功能：伤害', '威力：320'],
        效果: '对［3名敌方］造成［100%冰冷伤害］', // 故意缺元素
        描述: '缺元素非法技能。',
    };
    const productionSkill = {
        品质: '稀有', 类型: '主动', 消耗: '［动作：260 MP］',
        标签: ['生产', '锻造', '智力', '3名敌方', '核心功能：控制'],
        效果: '基础词条：［Ⅲ预攻］',
        元素: 'Ⅲ水 Ⅲ水 Ⅱ冥', 描述: '误分类生产技能。',
    };
    const member = {
        姓名: '塞西', 等级: 5,
        生命值: { 当前: 800, 上限: 800 },
        法力值: { 当前: 1000, 上限: 1000 },
        体力值: { 当前: 1000, 上限: 1000 },
        属性: { 力量: 10, 敏捷: 20, 体质: 10, 智力: 20, 精神: 20 },
        技能: {
            霜刃回响: ATTACK_TEXT,          // 文本块直接进 MVU 同类槽
            霜潮布阵: clone(ACTION_OBJ),
            缺元素技: clone(missingSkill),
            误分类生产: clone(productionSkill),
            旧式技: clone(OLD_SKILL),
        },
    };
    const report = readSkillsReport(member);
    const names = report.skills.map(s => s.name);
    ok(names.includes('霜刃回响') && names.includes('霜潮布阵'), '新协议文本与结构化技能都进入技能列表', names);
    ok(names.includes('旧式技'), '旧卡仍在列表（走旧路径）', names);
    ok(!names.includes('缺元素技'), '非法新协议技能被排除出牌池', names);
    ok(!names.includes('误分类生产'), '生产技能被排除出牌池', names);
    ok(report.excluded.some(x => x.name === '缺元素技' && x.code === 'MISSING_ELEMENTS'), '非法技能有明确排除原因', report.excluded);
    ok(report.excluded.some(x => x.name === '误分类生产' && x.code === 'PRODUCTION_SKILL'), '生产技能有明确排除原因', report.excluded);
    const legacy = report.skills.find(s => s.name === '旧式技');
    ok(Array.isArray(legacy.lex) && legacy.lex.some(x => x.id === 'FORTIFY'), '旧卡仍保留旧词缀反查', legacy.lex);
    ok(!legacy.protocol, '旧卡没有被套上新协议标记');
    pass('readSkillsReport：新协议进牌池、非法/生产附原因剔除、旧卡走旧路');

    const arr = readSkills(member);
    eq(arr.length, report.skills.length, 'readSkills 与明细版技能数量一致');
    ok(Array.isArray(arr.excluded) && arr.excluded.length === 2, 'readSkills 数组附带排除明细');
    pass('readSkills 返回数组附带 excluded 诊断');

    const sd = {
        主角: {
            姓名: '主角', 生命值: { 当前: 1000, 上限: 1000 },
            属性: { 力量: 10, 敏捷: 10, 体质: 10, 智力: 10, 精神: 10 },
            队伍: { 塞西: member },
        },
    };
    const units = readPartyUnits(sd, null, {});
    ally = units.find(u => u.name === '塞西');
    ok(ally, 'readPartyUnits 读到卡内队友');
    eq(ally.skills.map(s => s.name).sort(), ['旧式技', '霜刃回响', '霜潮布阵'].sort(), '队友技能列表走新适配 + 旧路径');
    eq(ally.skills.find(s => s.name === '霜刃回响').kind, 'atk');
    eq(ally.skills.find(s => s.name === '霜潮布阵').kind, 'act');
    pass('readPartyUnits → 卡内队友技能真正使用新适配');
}

/* ============================ [5] 引擎：攻击技能走真实元素效果 ============================ */
console.log('[5] combat-v7：攻击技能进入元素卡路径');
{
    const hero = mkFighter(ally.skills, { id: 'hero' });
    const f = createFighter(hero);
    const cards = cardsOf(f);
    const attack = cards.find(c => c.name === '霜刃回响');
    ok(attack, 'createFighter 后卡池存在霜刃回响');
    ok(!attack.basic, '不是普通攻击兜底卡');
    eq(attack.kind, 'atk');
    eq(attack.hasElementData, true);
    eq(attack.resolvedEffect && attack.resolvedEffect.valid, true);
    eq(attack.resolvedEffect.carrier, 'attack');
    eq(attack.resolvedEffect.effectChain.map(e => e.name), ['霜暴', '霜暴回廊']);
    eq(attack.cost, { mp: 0, sp: 260 });
    eq(attack.power, 320);
    eq(attack.targetMode, 'threeEnemies');
    eq(attack.lex.length, 0, '新协议卡不叠加旧词缀');
    pass('createFighter/cardsOf：识别为元素攻击卡并生成真实效果链（非旧词缀/普通攻击）');

    const st = createBattle({
        allies: [hero],
        enemies: [mkEnemy(1), mkEnemy(2), mkEnemy(3)],
        seed: 'element-protocol-attack',
    });
    const actor = st.allies[0];
    eq(st.activeId, actor.id, '高敏捷主角先手');
    const beforeSp = actor.sp.cur;
    const beforeHp = findFighter(st, 'e1').hp.cur;
    const r = playCard(st, actor, attack, ['e1']);
    eq(r.ok, true, '元素攻击卡可以真实出牌');
    eq(actor.sp.cur, beforeSp - 260, '真实扣除 SP 消耗');
    ok(findFighter(st, 'e1').hp.cur < beforeHp, '真实造成伤害');
    ok(st.events.some(e => e.kind === 'element' && e.effectId === 'element.风水.2'), '走 1.2 元素组合效果');
    ok(st.events.some(e => e.kind === 'element' && e.effectId === 'element.风水水.3'), '走 1.2.3 元素组合效果');
    ok(st.events.some(e => e.kind === 'element-damage' && e.targetId === 'e1'), '元素直接伤害事件产生');
    pass('playCard：真实 SP 消耗 + 元素效果链结算');
}

/* ============================ [6] 引擎：动作技能走 actionAffix，不进攻击倍率 ============================ */
console.log('[6] combat-v7：动作技能基础词条与结算路径');
{
    const actSkill = ally.skills.find(s => s.name === '霜潮布阵');
    const f = createFighter(mkFighter([actSkill], { id: 'hero2' }));
    const cards = cardsOf(f);
    const act = cards.find(c => c.name === '霜潮布阵');
    ok(act, '动作技能进入卡池');
    eq(act.kind, 'act');
    eq(act.power, 0);
    ok(act.basicAffix && !act.basicAffix.error, 'normalizeCard 识别基础词条', act.basicAffix);
    eq(act.basicAffix.name, '预攻');
    eq(act.basicAffix.lv, 3);
    eq(act.basicAffix.value, 16);
    pass('动作卡不经攻击倍率路径，actionAffix 识别 Ⅲ预攻');

    const st = createBattle({
        allies: [mkFighter([actSkill], { id: 'hero2' })],
        enemies: [mkEnemy(1), mkEnemy(2), mkEnemy(3)],
        seed: 'element-protocol-action',
    });
    const actor = st.allies[0];
    const hpBefore = st.enemies.map(e => e.hp.cur);
    const mpBefore = actor.mp.cur;
    const r = playCard(st, actor, act, ['e1', 'e2', 'e3']);
    eq(r.ok, true, '动作技能可以真实出牌');
    eq(actor.mp.cur, mpBefore - 260, '真实扣除 MP 消耗');
    const affixEv = st.events.find(e => e.kind === 'action-affix' && e.skill === '霜潮布阵');
    ok(affixEv && affixEv.name === '预攻' && affixEv.level === 3, '引擎结算基础词条事件', affixEv);
    eq(st.enemies.map(e => e.hp.cur), hpBefore, '动作控制不产生即时攻击伤害');
    eq(st.events.some(e => e.kind === 'hit'), false, '动作技能不走攻击命中路径');
    ok(actor.status.some(s => s.preAttack === 16), '预攻状态落地');
    pass('playCard：动作技能由 actionAffix 真实结算，不进入攻击路径');
}

/* ============================ [7] skillFields（主角快照入口）也使用新适配 ============================ */
console.log('[7] skillFields（主角快照 skill bucket）实际接入');
{
    const heroSkillSrc = {
        品质: '稀有', 类型: '主动', 消耗: '［攻击：260 SP］',
        标签: ['敏捷', '3名敌方', '核心功能：伤害', '威力：320'],
        效果: ['对［3名敌方］造成［100%冰冷伤害］', '元素：Ⅲ风 Ⅲ水 Ⅲ水'],
        描述: '主角技能。',
    };
    const fields = skillFields(heroSkillSrc);
    ok(!fields.craftOnly, '合法新协议主角技能不被标排除');
    eq(fields.kind, 'atk');
    eq(fields.cost, { mp: 0, sp: 260 });
    eq(fields.power, 320);
    eq(fields.elements, 'Ⅲ风 Ⅲ水 Ⅲ水');
    eq(fields.attr, 'agi');
    eq(fields.target, '3名敌方');
    eq(fields.coreFunction, '伤害');
    eq(fields.protocol, PROTOCOL_TAG);
    const named = Object.assign({ name: '霜刃回响' }, fields);
    const f = createFighter(mkFighter([named], { id: 'hero-snapshot' }));
    const card = cardsOf(f).find(c => c.name === '霜刃回响');
    ok(card && card.resolvedEffect && card.resolvedEffect.valid, 'skillFields 输出可直接进入引擎');
    eq(card.resolvedEffect.effectChain[1].name, '霜暴回廊');
    pass('skillFields：主角快照技能字段来自新适配并进入引擎');

    const badFields = skillFields({
        品质: '稀有', 类型: '主动', 消耗: '［攻击：260 SP］',
        标签: ['敏捷', '3名敌方', '核心功能：伤害', '威力：320'],
        效果: '对［3名敌方］造成［100%冰冷伤害］',
        描述: '缺元素。',
    });
    eq(badFields.craftOnly, true, '非法新协议主角技能被标排除');
    eq(badFields.protocolError.code, 'MISSING_ELEMENTS');
    const badFighter = createFighter(mkFighter([Object.assign({ name: '缺元素' }, badFields)], { id: 'hero-bad' }));
    ok(!cardsOf(badFighter).some(c => c.name === '缺元素'), '排除技能不会进入主角战斗牌池');
    pass('skillFields：非法新协议主角技能不进战斗牌池且有原因');
}

/* ============================ [8] 旧卡兼容回归 ============================ */
console.log('[8] 旧卡继续走原路径');
{
    const member = { 技能: { 旧式技: clone(OLD_SKILL) } };
    const skills = readSkills(member);
    eq(skills.length, 1);
    const s = skills[0];
    ok(Array.isArray(s.lex) && s.lex.some(x => x.id === 'FORTIFY'), '旧词缀仍由 parseItemProtocol 反查');
    ok(!s.protocol, '旧卡无新协议标记');
    const f = createFighter(mkFighter(skills, { id: 'legacy' }));
    const card = cardsOf(f).find(c => c.name === '旧式技');
    ok(card, '旧卡仍进入卡池');
    eq(card.lex.some(x => x.id === 'FORTIFY'), true, '旧卡旧词缀仍被引擎读取');
    pass('旧卡：readSkills 与引擎旧词缀路径无回归');
}

/* ============================ [9] 新协议 JSON 敌人信号 → 引擎全链路 ============================ */
console.log('[9] 新协议 BATTLE_SIGNAL（中文键）→ 技能/装备/消耗品 resolvedEffect');
{
    const foe = {
        name: '霜骸守卫', level: 5, count: 1,
        属性: { 力量: 5, 敏捷: 4, 体质: 5, 智力: 3, 精神: 3 },
        资源: { HP: 1200, MP: 500, SP: 700 },
        技能: [
            {
                名称: '断骨寒斩', 品质: '稀有', 类型: '主动', 消耗: '［攻击：200 SP］',
                标签: ['敏捷', '单体敌方', '核心功能：伤害', '威力：360'],
                效果: ['对［单体敌方］造成［100%锐风伤害］'], 元素: 'Ⅲ风 Ⅱ风 Ⅲ水', 描述: '骨刃贴地斜挑。',
            },
            {
                名称: '枯骨战号', 品质: '优良', 类型: '主动', 消耗: '［动作：120 MP］',
                标签: ['精神', '自身', '核心功能：增益'], 效果: ['基础词条：［Ⅱ预攻］'], 元素: 'Ⅱ冥 Ⅰ冥', 描述: '低吼。',
            },
            { 名称: '霜骨护体', 品质: '优良', 类型: '被动', 标签: ['体质', '自身'], 效果: [], 元素: 'Ⅱ土 Ⅱ土', 描述: '霜壳。' },
            // 非法样本：元素数量（2）≠ 稀有 3 槽位 —— 适配层应剔除，不进战斗牌池
            {
                名称: '残缺霜技', 品质: '稀有', 类型: '主动', 消耗: '［攻击：200 SP］',
                标签: ['敏捷', '单体敌方', '核心功能：伤害', '威力：300'],
                效果: ['对［单体敌方］造成［100%锐风伤害］'], 元素: 'Ⅲ风 Ⅱ水', 描述: '非法样本。',
            },
        ],
        装备: [
            { 名称: '霜纹骨刀', 品质: '稀有', 类型: '单手剑', 标签: ['敏捷'], 效果: ['［攻击：160］'], 元素: 'Ⅲ风 Ⅲ水 Ⅱ风', 描述: '骨刀。' },
            { 名称: '冻土披风', 品质: '优良', 类型: '披风', 标签: ['体质'], 效果: ['［防御：60］［HP：+320］'], 元素: 'Ⅱ土 Ⅰ土', 描述: '披风。' },
        ],
        道具: [
            {
                名称: '霜爆瓶', 品质: '优良', 类型: '消耗品', 数量: 2, 标签: ['智力', '2名敌方', '核心功能：伤害'],
                效果: ['对［2名敌方］造成［220点冰冷伤害］'], 元素: 'Ⅱ水 Ⅱ水', 描述: '冰瓶。',
            },
        ],
    };
    const sig = parseBattleSignal('风雪中，骨甲摩擦作响。\n<!-- BATTLE_SIGNAL: ' + JSON.stringify({ foes: [foe] }) + ' -->');
    ok(sig.ok && sig.enemies.length === 1, '新协议 JSON 信号解析成功', sig.errors);
    eq(sig.enemies[0].atk, 160, '装备效果行攻击值进入单位面板');
    eq(sig.enemies[0].def, 60, '装备效果行防御值进入单位面板');
    eq(sig.enemies[0].skills.length, 3, '三条合法技能进入信号单位（非法槽位技能被剔除）');
    eq(sig.enemies[0].equipment.length, 2, '两件装备进入信号单位');
    eq(sig.enemies[0].items.length, 1, '消耗品进入信号单位道具列表');

    const f = createFighter({ ...sig.enemies[0], side: 'enemy' });
    const cards = cardsOf(f);
    for (const name of ['断骨寒斩', '枯骨战号', '霜爆瓶']) {
        const card = cards.find(c => c.name === name);
        ok(card && card.resolvedEffect && card.resolvedEffect.valid === true, name + ' → resolvedEffect 有效', card && card.resolvedEffect);
    }
    ok(!cards.some(c => c.name === '残缺霜技'), '元素数量≠品质槽位的技能不进战斗牌池');
    eq(f.passiveSkills.length, 1, '被动技能进入被动槽');
    ok(f.passiveSkills[0].resolvedEffect && f.passiveSkills[0].resolvedEffect.valid === true, '被动技能 resolvedEffect 有效');
    eq(f.equip.length, 2, '两件装备进入战斗者');
    const cloak = f.equip.find(e => e.name === '冻土披风');
    ok(cloak && cloak.resolvedEffect && cloak.resolvedEffect.valid === true, '披风装备元素解析有效');
    eq(cloak.resolvedEffect.carrier, 'armor', '披风归为防具载体（不再是饰品）');
    eq(cloak.resolvedEffect.attribute, '体质', '标签里的 体质 参与首元素校验');
    ok(f.equip.every(e => e.resolvedEffect && e.resolvedEffect.valid === true), '全部装备元素组合有效');
    const itemCard = cards.find(c => c.name === '霜爆瓶');
    eq(itemCard.absoluteDamage, 220, '消耗品绝对伤害 220');
    eq(itemCard.uses, 2, '消耗品数量 2');
    eq(itemCard.resolvedEffect.carrier, 'consumable', '消耗品载体 consumable');
    pass('BATTLE_SIGNAL 新协议敌人：技能/装备/消耗品 resolvedEffect 有效，非法槽位技能被剔除');
}

console.log(`\n新协议输入适配测试通过：${passed} 组断言全部成功`);
