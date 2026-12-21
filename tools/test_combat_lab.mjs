import {randomParty} from '../ui/combat_lab_random.js';
import {clusterInfo} from '../src/combat-v7.js';
import {attrCapOf, TALENTS, qualityOfLevel, attrSum, poolsFor} from '../src/core_numbers.js';
/**
 * test_combat_lab.mjs — 设置页「战斗测试」的接线、协议校验与真实战斗验收
 *
 * 不依赖浏览器：用假弹窗根节点 + 假事件驱动真实的 openCombatLab()，
 * 再用真实 createFighter / createBattle / playCard 验证：
 *   1) 初始界面与默认摆阵（命名/等级/属性不倒退）
 *   2) 元素技能编辑面板：各品质生成/编辑 → collectUnits / ctx.combatV7.startTest 得到 resolvedEffect
 *   3) 动作技能基础词条：保存成引擎 actionAffix 可读文本，真实战斗产生 action-affix 且效果生效
 *   4) 错首元素 / 超品质 / 多基础词条 / 缺基础词条被拒（可读原因、不提交）
 *   5) 装备：三类生成、逐角色选择/换装/移除 → collectUnits 的 equip/数值 + 真实战斗的
 *      元素常驻/触发与基础攻防/资源变化
 *   6) 道具：生成/选择/数量与本场次数 → 真实卡池可出牌、用次扣减、不产生直接元素攻击伤害
 *   7) 旧版词缀兼容回归（61 词缀组装器保存仍可用）
 *   8) 设置页入口文案
 */
import { openCombatLab } from '../ui/combat_lab.js';
import * as EL from '../ui/combat_lab_elements.js';
import { optionsFor } from '../src/lexicon_build.js';
import Combat, {
    createFighter, cardsOf, createBattle, playCard, skipTurn, findFighter, currentFighter,
    actionAffix, ACTION_VALUES,
} from '../src/combat-v7.js';
import { EQUIP_ATKDEF, EQUIP_HP, TRINKET_CHECK, POWER_RANGE, COST_RANGE } from '../src/core_numbers.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

/* ---------- 假 DOM ---------- */
const handlers = {};
const mount = {
    innerHTML: '',
    addEventListener(type, fn) { handlers[type] = fn; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
};
function click(attrs) {
    const el = { getAttribute: (k) => (k in attrs ? attrs[k] : null) };
    handlers.click({ target: { closest: () => el } });
}
function change(attrs, value) {
    const el = { getAttribute: (k) => (k in attrs ? attrs[k] : null), value };
    handlers.change({ target: el });
}

/* ---------- 假 ctx ---------- */
let started = null;
let stageOpened = null;
const ctx = {
    esc: (x) => String(x == null ? '' : x),
    openModal(o) {
        ok(typeof o.bodyHtml === 'string' && o.bodyHtml.indexOf('cl-mount') >= 0, '弹窗挂载点存在');
        o.onOpen({ querySelector: () => mount }, () => {});
        return { close() {} };
    },
    combatV7: {
        startTest(o) { started = o; return { ok: true, state: {}, test: true }; },
    },
    openBattleStage(o) { stageOpened = o || {}; },
};

function startNow() {
    started = null;
    click({ 'data-cl': 'start' });
    if (!started) {
        const m = mount.innerHTML.match(/cl-msg err">([^<]*)</);
        ok(false, '点「进入对战界面」应能开战（实际被拦）', m ? m[1] : 'no-msg');
    }
    return started || { units: { hero: {}, allies: [], enemies: [] } };
}
function errMsg(html) {
    const m = html.match(/cl-msg err">([^<]*)</);
    return m ? m[1] : '';
}
function countOf(html, needle) {
    return html.split(needle).length - 1;
}

/* ---------- 战斗测试夹具（与 src/combat-v7.js 真实接口一致） ---------- */
function mkEnemy(i, extra = {}) {
    return {
        id: 'e' + i, name: '敌' + i,
        attrs: { str: 1, agi: 1, con: 1, int: 1, spi: 1 },
        hp: { cur: 500000, max: 500000 }, eva: 0, hit: 0, def: 0,
        ...extra,
    };
}
function bigHero(over = {}) {
    return {
        id: 'hero', name: '测试者', level: 6,
        attrs: { str: 5, agi: 5, con: 5, int: 4, spi: 4 },
        hp: { cur: 500000, max: 500000 },
        mp: { cur: 100000, max: 100000 }, sp: { cur: 100000, max: 100000 },
        hit: 1000, eva: 0, ...over,
    };
}
function cardByName(st, actor, name) {
    const c = cardsOf(actor).find(x => x.name === name);
    ok(!!c, '真实卡池里应能找到卡：' + name, cardsOf(actor).map(x => x.name));
    return c;
}
function advanceTo(st, id, cap = 40) {
    let n = 0;
    while (!st.over && currentFighter(st) && currentFighter(st).id !== id && n++ < cap) skipTurn(st);
    return currentFighter(st);
}
/** 结束当前行动者的回合，走到下一位指定行动者（跨回合也行）。 */
function nextTurnTo(st, id, cap = 20) {
    let n = 0;
    skipTurn(st);
    while (!st.over && currentFighter(st) && currentFighter(st).id !== id && n++ < cap) skipTurn(st);
    return currentFighter(st);
}

/* ---------- 纯模块校验（不经 UI 的拒收路径） ---------- */
{
    const base = {
        family: 'element', name: '校验样例', kind: 'atk', quality: '稀有', attribute: 'str',
        coreFunction: '伤害', target: '单体敌方', power: 300, costMp: 300, costSp: 0,
        elements: [{ key: '火', level: 3 }, { key: '风', level: 2 }, { key: '土', level: 2 }],
    };
    ok(EL.resolveSkillSpec(base).ok, '基准元素攻击技能通过校验');
    const wrongFirst = EL.resolveSkillSpec({ ...base, elements: [{ key: '水', level: 3 }, { key: '风', level: 2 }, { key: '土', level: 2 }] });
    ok(!wrongFirst.ok && /首元素必须与力量关联元素火一致/.test(wrongFirst.errors.join()), '错首元素被拒（可读原因）', wrongFirst.errors);
    const tooManySlots = EL.resolveSkillSpec({ ...base, elements: [{ key: '火', level: 3 }, { key: '风', level: 2 }] });
    ok(!tooManySlots.ok && /元素槽位数量（2）必须等于「稀有」品质槽位（3）/.test(tooManySlots.errors.join()), '元素槽数与品质不符被拒', tooManySlots.errors);
    const overLv = EL.resolveSkillSpec({ ...base, quality: '普通', elements: [{ key: '火', level: 3 }], power: 80, costMp: 50 });
    ok(!overLv.ok && /元素等级不得超过普通品质上限 1/.test(overLv.errors.join()), '元素等级超品质被拒', overLv.errors);
    const actBase = {
        family: 'element', name: '动作校验', kind: 'act', quality: '优良', attribute: 'int',
        coreFunction: '增益', target: '自身', power: 0, costMp: 60, costSp: 0,
        elements: [{ key: '水', level: 2 }, { key: '水', level: 2 }],
        affix: { name: '预攻', lv: 3 },
    };
    ok(EL.resolveSkillSpec(actBase).ok, '基准动作技能（带一条基础词条）通过校验');
    const multiAffix = EL.resolveSkillSpec({ ...actBase, affixText: 'Ⅰ预攻 Ⅰ治疗' });
    ok(!multiAffix.ok && /只能有一条基础词条/.test(multiAffix.errors.join()), '多基础词条被拒', multiAffix.errors);
    const noAffix = EL.resolveSkillSpec({ ...actBase, affix: null });
    ok(!noAffix.ok && /必须且只能写一条基础词条/.test(noAffix.errors.join()), '动作技能缺基础词条被拒', noAffix.errors);
    const atkWithAffix = EL.resolveSkillSpec({ ...base, affix: { name: '预攻', lv: 1 } });
    ok(!atkWithAffix.ok && /只有动作技能写基础词条/.test(atkWithAffix.errors.join()), '攻击技能写基础词条被拒', atkWithAffix.errors);
    const protecWrongTarget = EL.resolveSkillSpec({ ...actBase, affix: { name: '援护', lv: 2 }, target: '自身' });
    ok(!protecWrongTarget.ok && /援护/.test(protecWrongTarget.errors.join()), '援护目标非单体友方被拒', protecWrongTarget.errors);
    const healWrongTarget = EL.resolveSkillSpec({ ...actBase, coreFunction: '治疗', affix: { name: '治疗', lv: 2 }, target: '单体敌方' });
    ok(!healWrongTarget.ok && /治疗动作技能的目标须为友方|治疗」的目标须为/.test(healWrongTarget.errors.join()), '治疗动作技能选敌方目标被拒', healWrongTarget.errors);
    const actDamage = EL.resolveSkillSpec({ ...actBase, coreFunction: '伤害' });
    ok(!actDamage.ok && /动作技能的核心功能不要写「伤害」/.test(actDamage.errors.join()), '动作技能核心功能写伤害被拒', actDamage.errors);
    const atkSelf = EL.resolveSkillSpec({ ...base, target: '自身' });
    ok(!atkSelf.ok && /攻击技能只能用敌方目标/.test(atkSelf.errors.join()), '攻击技能目标非敌方被拒', atkSelf.errors);
    const passiveBad = EL.resolveSkillSpec({ ...base, kind: 'passive', target: '自身', coreFunction: '', costMp: 0, power: 0 });
    ok(passiveBad.ok, '被动元素技能（无消耗/威力/核心功能）通过校验');
    const passiveWithPower = EL.resolveSkillSpec({ ...base, kind: 'passive', target: '自身', coreFunction: '', power: 300 });
    ok(!passiveWithPower.ok && /被动技能不写消耗、威力/.test(passiveWithPower.errors.join()), '被动技能写威力被拒', passiveWithPower.errors);
    const passiveBadTarget = EL.resolveSkillSpec({ ...base, kind: 'passive', target: '单体敌方', coreFunction: '', power: 0, costMp: 0 });
    ok(!passiveBadTarget.ok && /被动技能的目标只能是自身/.test(passiveBadTarget.errors.join()), '被动技能目标非自身被拒', passiveBadTarget.errors);
    const badPower = EL.resolveSkillSpec({ ...base, power: 999999 });
    ok(!badPower.ok && /不在「稀有」区间/.test(badPower.errors.join()), '攻击威力超区间被拒', badPower.errors);
    const bothCost = EL.resolveSkillSpec({ ...base, costMp: 300, costSp: 100 });
    ok(!bothCost.ok && /MP 或 SP 二选一/.test(bothCost.errors.join()), '消耗同时写 MP/SP 被拒', bothCost.errors);
    // 装备
    const eqWeapon = {
        family: 'element', name: '校验武器', slot: 'weapon', form: '单手剑', quality: '稀有', attribute: 'str',
        atk: 150, elements: [{ key: '火', level: 3 }, { key: '风', level: 2 }, { key: '风', level: 2 }],
    };
    ok(EL.resolveEquipSpec(eqWeapon).ok, '基准武器通过校验');
    ok(!EL.resolveEquipSpec({ ...eqWeapon, atk: 9999 }).ok, '武器攻击超区间被拒');
    ok(!EL.resolveEquipSpec({ ...eqWeapon, atk: 10 }).ok, '武器攻击低于区间被拒');
    ok(!EL.resolveEquipSpec({ ...eqWeapon, elements: [{ key: '水', level: 3 }, { key: '风', level: 2 }, { key: '风', level: 2 }] }).ok, '装备错首元素被拒');
    ok(!EL.resolveEquipSpec({ ...eqWeapon, form: '戒指' }).ok, '武器槽写饰品形态被拒');
    const eqArmorNormal = {
        family: 'element', name: '校验普通甲', slot: 'armor', form: '轻甲', quality: '普通', attribute: 'con',
        def: 15, resourceKind: 'hp', resourceVal: 150, elements: [{ key: '土', level: 1 }],
    };
    ok(!EL.resolveEquipSpec(eqArmorNormal).ok, '普通防具写 HP 被拒');
    ok(EL.resolveEquipSpec({ ...eqArmorNormal, resourceKind: '', resourceVal: 0 }).ok, '普通防具只写防御通过');
    const eqArmor = {
        family: 'element', name: '校验甲', slot: 'armor', form: '重甲', quality: '稀有', attribute: 'con',
        def: 150, resourceKind: 'hp', resourceVal: 800, elements: [{ key: '土', level: 2 }, { key: '土', level: 2 }, { key: '水', level: 2 }],
    };
    ok(EL.resolveEquipSpec(eqArmor).ok, '基准防具（防御+HP）通过');
    ok(!EL.resolveEquipSpec({ ...eqArmor, resourceKind: '' }).ok, '优良以上防具缺 HP/MP/SP 被拒');
    ok(!EL.resolveEquipSpec({ ...eqArmor, resourceVal: 99999 }).ok, '防具 HP 超区间被拒');
    const eqAcc = {
        family: 'element', name: '校验符', slot: 'accessory', form: '护符', quality: '史诗', attribute: 'spi',
        checkAttr: 'spi', checkVal: 3,
        elements: [{ key: '冥', level: 4 }, { key: '风', level: 4 }, { key: '水', level: 4 }, { key: '冥', level: 4 }],
    };
    ok(EL.resolveEquipSpec(eqAcc).ok, '基准饰品通过');
    ok(!EL.resolveEquipSpec({ ...eqAcc, checkVal: 9 }).ok, '饰品检定超区间被拒');
    ok(!EL.resolveEquipSpec({ ...eqAcc, checkAttr: '' }).ok, '饰品未写具体五维被拒');
    ok(!EL.resolveEquipSpec({ ...eqWeapon, quality: '传说', atk: 700, elements: [{ key: '火', level: 5 }, { key: '火', level: 5 }, { key: '火', level: 5 }, { key: '火', level: 5 }, { key: '火', level: 5 }] }).ok,
        '装备纯五元素被拒（不得生成法则/权柄）');
    ok(!EL.resolveEquipSpec({ ...eqWeapon, coreFunction: '伤害' }).ok, '装备写核心功能被拒');
    // 道具
    const itDamage = {
        family: 'element', name: '校验瓶', quality: '稀有', attribute: 'int', coreFunction: '伤害',
        target: '单体敌方', damageType: '冰冷', amount: 500, uses: 2, qty: 3,
        elements: [{ key: '水', level: 3 }, { key: '水', level: 2 }, { key: '火', level: 2 }],
    };
    const rItem = EL.resolveConsumableSpec(itDamage);
    ok(rItem.ok && rItem.card.kind === 'atk' && rItem.card.absoluteDamage === 500, '伤害消耗品卡形 = absoluteDamage');
    ok(rItem.card.resolvedEffect.effectChain.every(e => e.numbers.directDamage === 0), '消耗品元素链不产生直接攻击伤害');
    ok(!EL.resolveConsumableSpec({ ...itDamage, amount: 99999 }).ok, '消耗品伤害超区间被拒');
    ok(!EL.resolveConsumableSpec({ ...itDamage, target: '自身' }).ok, '伤害消耗品目标为友方被拒');
    ok(!EL.resolveConsumableSpec({ ...itDamage, coreFunction: '治疗', amount: 300 }).ok, '核心功能与基础数值不一致被拒');
    const itHeal = {
        family: 'element', name: '校验药', quality: '优良', attribute: 'int', coreFunction: '治疗',
        target: '自身', healKind: 'hp', amount: 300, uses: 1, qty: 2,
        elements: [{ key: '水', level: 2 }, { key: '水', level: 2 }],
    };
    ok(EL.resolveConsumableSpec(itHeal).ok, 'HP 回复消耗品通过');
    ok(EL.resolveConsumableSpec({ ...itHeal, healKind: 'mp' }).card.mp === 300, 'MP 回复消耗品卡形走 mp 字段');
    const spHeal = EL.resolveConsumableSpec({ ...itHeal, healKind: 'sp' });
    ok(!spHeal.ok && /SP/.test(spHeal.errors.join()), 'SP 回复被明确拒绝（引擎无字段，不伪造）', spHeal.errors);
    const itFunc = {
        family: 'element', name: '校验符', quality: '优良', attribute: 'spi', coreFunction: '功能',
        target: '自身', uses: 1, qty: 1,
        elements: [{ key: '冥', level: 2 }, { key: '冥', level: 2 }],
    };
    ok(EL.resolveConsumableSpec(itFunc).ok && EL.resolveConsumableSpec(itFunc).card.kind === 'act', '纯功能消耗品无数值也能通过');
    ok(!EL.resolveConsumableSpec({ ...itFunc, amount: 100 }).ok, '纯功能消耗品写数值被拒');
    ok(!EL.resolveConsumableSpec({ ...itFunc, uses: 0 }).ok, '本场使用次数 <1 被拒');
    // 各品质样例都能过
    let samplesOk = true;
    for (const q of EL.QUALITIES) {
        for (const k of ['atk', 'act', 'passive']) {
            for (let seed = 1; seed <= 6; seed++) {
                if (!EL.resolveSkillSpec(EL.sampleElementSkillSpec(seed, { quality: q, kind: k })).ok) samplesOk = false;
            }
        }
        for (const slot of ['weapon', 'armor', 'accessory']) {
            for (let seed = 1; seed <= 4; seed++) {
                if (!EL.resolveEquipSpec(EL.sampleEquipSpec(seed, { quality: q, slot })).ok) samplesOk = false;
            }
        }
        for (let seed = 1; seed <= 6; seed++) {
            if (!EL.resolveConsumableSpec(EL.sampleConsumableSpec(seed, { quality: q })).ok) samplesOk = false;
        }
    }
    ok(samplesOk, '六品质 × 三类型的随机合法样例全部能过校验');
}

/* ---------- 打开战斗测试页 ---------- */
openCombatLab(ctx);

/* ---------- 1. 初始界面 ---------- */
let html = mount.innerHTML;
ok(html.includes('我方') && html.includes('敌方'), '渲染我方 / 敌方两栏');
ok(html.includes('进入对战界面'), '底部有「进入对战界面」');
ok(html.includes('＋ 加队友') && html.includes('＋ 加敌人'), '能加队友 / 加敌人');
ok(html.includes('＋ 添加元素技能'), '技能入口是「＋ 添加元素技能」（元素组合当前协议）');
ok(html.includes('旧版兼容测试') && html.includes('旧版词缀技能'), '旧词缀组装器在「旧版兼容测试」区');
ok(html.includes('＋ 生成装备') && html.includes('＋ 生成道具'), '有装备与道具生成入口');
ok(html.includes('不读角色面板'), '写明不读角色面板');
ok(html.includes('测试者') && html.includes('敌人 1'), '默认给一个主角和一个敌人');
ok(!html.includes('霜暴回廊'), '不再以固定霜暴回廊为唯一新技能');

/* ---------- 2. 默认摆阵不倒退 ---------- */
{
    const s = startNow();
    ok(!!s, '初始摆阵能直接进入对战界面');
    const u = s.units || {};
    ok(stageOpened && /测试战斗/.test(stageOpened.note || ''), '随后打开对战全屏层', stageOpened);
    ok(u.hero && u.hero.id === 'hero', '主角在第 0 位且 id=hero');
    ok(u.hero.attrs.str === 5 && u.hero.attrs.agi === 5 && u.hero.attrs.con === 5
        && u.hero.attrs.int === 4 && u.hero.attrs.spi === 4, '默认主角五维 = Lv6 正常天赋 5/5/5/4/4', u.hero.attrs);
    ok(u.hero.hp.max === 1373 && u.hero.mp.max === 1000 && u.hero.sp.max === 1250,
        '默认主角 HP/MP/SP = 资源公式 + 中位防具 HP', u.hero);
    ok(u.hero.atk === 65 && u.hero.def === 65 && u.hero.hit === 0 && u.hero.eva === 0,
        '默认主角攻击/防御 = 中位装备，命中/闪避按优良装备表为 0', u.hero);
    ok(Array.isArray(u.hero.equip) && u.hero.equip.length === 0, '默认无已装备物', u.hero.equip);
    ok(Array.isArray(u.hero.items) && u.hero.items.length === 0, '默认无道具', u.hero.items);
    ok(u.enemies[0].attrs.str === 5 && u.enemies[0].attrs.agi === 5 && u.enemies[0].attrs.con === 5
        && u.enemies[0].attrs.int === 4 && u.enemies[0].attrs.spi === 3, '默认敌人五维 = Lv5 正常天赋 5/5/5/4/3', u.enemies[0].attrs);
    ok(u.enemies[0].hp.max === 1372 && u.enemies[0].mp.max === 875 && u.enemies[0].sp.max === 1250,
        '默认敌人资源按 Lv5 公式', u.enemies[0]);
}

/* ---------- 3. 命名 / 等级 / 属性编辑不倒退 ---------- */
click({ 'data-cl': 'reset' });
change({ 'data-cl': 'unit-field', 'data-key': 'ally-1', 'data-f': 'name' }, '摆阵主角');
change({ 'data-cl': 'unit-field', 'data-key': 'ally-1', 'data-f': 'level' }, '8');
change({ 'data-cl': 'unit-attr', 'data-key': 'ally-1', 'data-a': 'str' }, '9');
{
    const s = startNow();
    const h = s.units.hero;
    ok(h.name === '摆阵主角' && h.level === 8 && h.attrs.str === 9, '命名/等级/属性改动进入开战数据', [h.name, h.level, h.attrs]);
}
click({ 'data-cl': 'reset' });
click({ 'data-cl': 'unit-add', 'data-side': 'ally' });
click({ 'data-cl': 'unit-add', 'data-side': 'enemy' });
click({ 'data-cl': 'unit-add', 'data-side': 'enemy' });
ok(mount.innerHTML.includes('队友 2'), '加队友后出现队友 2');
ok(mount.innerHTML.includes('敌方（3 / 9）'), '敌方数量能加到 3', mount.innerHTML.match(/敌方（[^）]*）/)?.[0]);
click({ 'data-cl': 'reset' });

const HERO = 'ally-1';

/* ---------- 4. 元素技能编辑面板：拒收路径 ---------- */
{
    // 4.1 超品质（品质降到普通但槽 1 还是Ⅵ级）
    click({ 'data-cl': 'element-skill-new', 'data-key': HERO });
    ok(mount.innerHTML.includes('元素技能编辑') && mount.innerHTML.includes('data-editor="element-skill"'), '进入运行时元素编辑面板');
    ok(countOf(mount.innerHTML, 'data-cl="sb-elem-key"') === countOf(mount.innerHTML, 'data-cl="sb-elem-lv"'), '元素槽有成对元素/等级选择');
    change({ 'data-cl': 'sb-field', 'data-f': 'quality' }, '神话');
    ok(countOf(mount.innerHTML, 'data-cl="sb-elem-key"') === 6, '神话品质 = 6 个元素槽', countOf(mount.innerHTML, 'data-cl="sb-elem-key"'));
    change({ 'data-cl': 'sb-elem-lv', 'data-i': '0' }, '6');
    change({ 'data-cl': 'sb-field', 'data-f': 'quality' }, '普通');
    ok(countOf(mount.innerHTML, 'data-cl="sb-elem-key"') === 1, '普通品质 = 1 个元素槽');
    ok(/元素等级不得超过普通品质上限 1/.test(mount.innerHTML), '预览给出超品质的可读原因');
    change({ 'data-cl': 'sb-field', 'data-f': 'name' }, '超品质测试');
    click({ 'data-cl': 'sb-save' });
    ok(/元素技能还不合规/.test(errMsg(mount.innerHTML)) && /元素等级不得超过普通品质上限 1/.test(errMsg(mount.innerHTML)),
        '超品质技能保存被拒且原因是可读的', errMsg(mount.innerHTML));
    ok(startNow().units.hero.skills.length === 0, '被拒的技能不会进开战数据');
    click({ 'data-cl': 'sb-cancel' });

    // 4.2 错首元素
    click({ 'data-cl': 'element-skill-new', 'data-key': HERO });
    change({ 'data-cl': 'sb-field', 'data-f': 'name' }, '错首元素测试');
    change({ 'data-cl': 'sb-field', 'data-f': 'attribute' }, 'str');
    change({ 'data-cl': 'sb-field', 'data-f': 'quality' }, '稀有');
    change({ 'data-cl': 'sb-elem-key', 'data-i': '0' }, '水');
    click({ 'data-cl': 'sb-save' });
    ok(/首元素必须与力量关联元素火一致/.test(errMsg(mount.innerHTML)), '错首元素保存被拒（可读原因）', errMsg(mount.innerHTML));
    ok(startNow().units.hero.skills.length === 0, '错首元素技能不提交');
    click({ 'data-cl': 'sb-cancel' });

    // 4.3 动作技能缺基础词条 → 拒；补上一条 → 过
    click({ 'data-cl': 'element-skill-new', 'data-key': HERO });
    change({ 'data-cl': 'sb-field', 'data-f': 'name' }, '无词条动作');
    change({ 'data-cl': 'sb-field', 'data-f': 'quality' }, '优良');
    change({ 'data-cl': 'sb-field', 'data-f': 'kind' }, 'act');
    change({ 'data-cl': 'sb-field', 'data-f': 'attribute' }, 'int');
    change({ 'data-cl': 'sb-field', 'data-f': 'coreFunction' }, '增益');
    change({ 'data-cl': 'sb-field', 'data-f': 'target' }, '自身');
    change({ 'data-cl': 'sb-field', 'data-f': 'costMp' }, '50');
    change({ 'data-cl': 'sb-field', 'data-f': 'costSp' }, '0');
    change({ 'data-cl': 'sb-elem-key', 'data-i': '0' }, '水');
    change({ 'data-cl': 'sb-elem-lv', 'data-i': '0' }, '2');
    change({ 'data-cl': 'sb-elem-key', 'data-i': '1' }, '水');
    change({ 'data-cl': 'sb-elem-lv', 'data-i': '1' }, '2');
    change({ 'data-cl': 'sb-field', 'data-f': 'affixName' }, '');
    click({ 'data-cl': 'sb-save' });
    ok(/必须且只能写一条基础词条/.test(errMsg(mount.innerHTML)), '动作技能缺基础词条被拒', errMsg(mount.innerHTML));
    ok(startNow().units.hero.skills.length === 0, '缺基础词条的动作技能不提交');
    // 补上［Ⅲ预攻］保存
    change({ 'data-cl': 'sb-field', 'data-f': 'name' }, '预攻架势');
    change({ 'data-cl': 'sb-field', 'data-f': 'affixName' }, '预攻');
    change({ 'data-cl': 'sb-field', 'data-f': 'affixLv' }, '3');
    click({ 'data-cl': 'sb-save' });
    ok(/元素技能「预攻架势」已保存/.test(mount.innerHTML), '动作技能补上基础词条后保存成功', errMsg(mount.innerHTML) || mount.innerHTML.match(/cl-msg[^<]*|元素技能还不合规[^<]*/)?.[0]);

    // 4.4 迅捷步法（同元素、同核心功能，只换基础词条；用于真实战斗对比）
    click({ 'data-cl': 'element-skill-new', 'data-key': HERO });
    change({ 'data-cl': 'sb-field', 'data-f': 'name' }, '迅捷步法');
    change({ 'data-cl': 'sb-field', 'data-f': 'quality' }, '优良');
    change({ 'data-cl': 'sb-field', 'data-f': 'kind' }, 'act');
    change({ 'data-cl': 'sb-field', 'data-f': 'attribute' }, 'int');
    change({ 'data-cl': 'sb-field', 'data-f': 'coreFunction' }, '增益');
    change({ 'data-cl': 'sb-field', 'data-f': 'target' }, '自身');
    change({ 'data-cl': 'sb-field', 'data-f': 'costMp' }, '50');
    change({ 'data-cl': 'sb-elem-key', 'data-i': '0' }, '水');
    change({ 'data-cl': 'sb-elem-lv', 'data-i': '0' }, '2');
    change({ 'data-cl': 'sb-elem-key', 'data-i': '1' }, '水');
    change({ 'data-cl': 'sb-elem-lv', 'data-i': '1' }, '2');
    change({ 'data-cl': 'sb-field', 'data-f': 'affixName' }, '迅捷');
    change({ 'data-cl': 'sb-field', 'data-f': 'affixLv' }, '3');
    click({ 'data-cl': 'sb-save' });
    ok(/元素技能「迅捷步法」已保存/.test(mount.innerHTML), '第二条动作技能保存成功');

    // 4.5 测试炎击（真实攻击技能，用于装备/基础词条战斗验证）
    click({ 'data-cl': 'element-skill-new', 'data-key': HERO });
    change({ 'data-cl': 'sb-field', 'data-f': 'name' }, '测试炎击');
    change({ 'data-cl': 'sb-field', 'data-f': 'quality' }, '稀有');
    change({ 'data-cl': 'sb-field', 'data-f': 'kind' }, 'atk');
    change({ 'data-cl': 'sb-field', 'data-f': 'attribute' }, 'str');
    change({ 'data-cl': 'sb-field', 'data-f': 'coreFunction' }, '伤害');
    change({ 'data-cl': 'sb-field', 'data-f': 'target' }, '单体敌方');
    change({ 'data-cl': 'sb-field', 'data-f': 'power' }, '250');
    change({ 'data-cl': 'sb-field', 'data-f': 'costMp' }, '200');
    change({ 'data-cl': 'sb-field', 'data-f': 'costSp' }, '0');
    change({ 'data-cl': 'sb-elem-key', 'data-i': '0' }, '火');
    change({ 'data-cl': 'sb-elem-lv', 'data-i': '0' }, '3');
    change({ 'data-cl': 'sb-elem-key', 'data-i': '1' }, '风');
    change({ 'data-cl': 'sb-elem-lv', 'data-i': '1' }, '2');
    change({ 'data-cl': 'sb-elem-key', 'data-i': '2' }, '土');
    change({ 'data-cl': 'sb-elem-lv', 'data-i': '2' }, '3');
    click({ 'data-cl': 'sb-save' });
    ok(/元素技能「测试炎击」已保存/.test(mount.innerHTML), '攻击技能保存成功');
}

/* ---------- 5. 各品质元素技能：随机填充 → 保存 → 开战数据 ---------- */
const QUALITY_KINDS = ['atk', 'act', 'passive', 'atk', 'act', 'passive'];
EL.QUALITIES.forEach((q, idx) => {
    click({ 'data-cl': 'element-skill-new', 'data-key': HERO });
    change({ 'data-cl': 'sb-field', 'data-f': 'name' }, '品质' + q + '技能');
    change({ 'data-cl': 'sb-field', 'data-f': 'quality' }, q);
    change({ 'data-cl': 'sb-field', 'data-f': 'kind' }, QUALITY_KINDS[idx]);
    click({ 'data-cl': 'sb-sample' });
    click({ 'data-cl': 'sb-save' });
    ok(new RegExp('元素技能「品质' + q + '技能」已保存').test(mount.innerHTML), '品质「' + q + '」随机填充并保存成功',
        errMsg(mount.innerHTML) || mount.innerHTML.match(/元素技能「[^」]*」已保存/)?.[0]);
});
// 编辑一条已保存的技能
{
    // hero 技能表顺序：0 预攻架势 1 迅捷步法 2 测试炎击 3..8 六品质
    click({ 'data-cl': 'element-skill-edit', 'data-key': HERO, 'data-i': '3' });
    ok(mount.innerHTML.includes('元素技能编辑') && /value="品质普通技能"/.test(mount.innerHTML), '点编辑进入元素编辑面板并带出原字段');
    change({ 'data-cl': 'sb-field', 'data-f': 'name' }, '品质普通技能改');
    click({ 'data-cl': 'sb-save' });
    ok(/元素技能「品质普通技能改」已保存/.test(mount.innerHTML), '编辑后保存成功');
}

let units = startNow().units;
{
    const hero = units.hero;
    ok(hero.skills.length === 9, '主角带 9 个元素技能（2 动作 + 1 攻击 + 6 品质）', hero.skills.map(s => s.name));
    ok(hero.skills.every(s => s.family === 'element' && s.hasElementData === true), '所有技能都带元素标记');
    ok(hero.skills.every(s => s.resolvedEffect && s.resolvedEffect.valid === true), 'collectUnits → startTest：全部技能都有有效 resolvedEffect');
    ok(hero.skills.some(s => s.name === '品质普通技能改'), '编辑后的技能名进入开战数据');
    EL.QUALITIES.forEach(q => {
        const wantName = q === '普通' ? '品质普通技能改' : ('品质' + q + '技能');
        const card = hero.skills.find(s => s.name === wantName);
        if (!card) { ok(false, '找不到' + wantName); return; }
        const slots = EL.slotsOfQuality(q);
        ok(card.resolvedEffect.elements.length === slots, '「' + q + '」技能元素槽数 = ' + slots, card.resolvedEffect.elements);
        ok(card.resolvedEffect.elements.every(e => e.level <= slots), '「' + q + '」技能元素等级不超品质');
        ok(card.resolvedEffect.effectChain.length === (slots >= 2 ? slots - 1 : 0), '「' + q + '」技能效果档位数正确', card.resolvedEffect.effectChain.length);
    });
    const preAtk = hero.skills.find(s => s.name === '预攻架势');
    ok(preAtk && preAtk.basicAffix === 'Ⅲ预攻' && preAtk.basicAffixText === 'Ⅲ预攻', '动作技能保存成引擎可读的 basicAffix 文本', preAtk && preAtk.basicAffix);
    ok(actionAffix(preAtk) && actionAffix(preAtk).name === '预攻' && actionAffix(preAtk).lv === 3 && actionAffix(preAtk).value === ACTION_VALUES.预攻[2],
        '引擎 actionAffix 能解析保存的基础词条', actionAffix(preAtk));

    // 真实 createFighter：技能卡 / 被动 / 基础词条
    const f = createFighter({ ...hero, side: 'ally', pos: 1 });
    const cards = cardsOf(f);
    const atkCard = cards.find(c => c.name === '测试炎击');
    ok(!!atkCard && atkCard.resolvedEffect.valid === true && atkCard.kind === 'atk', '真实卡池：攻击技能卡带有效元素效果');
    ok(atkCard.cost.mp === 200 && atkCard.power === 250 && atkCard.pct === 1, '真实卡池：威力/消耗按协议字段进入引擎', { mp: atkCard.cost.mp, power: atkCard.power, pct: atkCard.pct });
    const actCard = cards.find(c => c.name === '预攻架势');
    ok(!!actCard && actCard.basicAffix && actCard.basicAffix.name === '预攻' && actCard.basicAffix.lv === 3,
        '真实卡池：动作技能带引擎解析后的 basicAffix', actCard && actCard.basicAffix);
    ok(f.passiveSkills.length === 2 && f.passiveSkills.every(s => s.resolvedEffect.valid === true),
        '真实 createFighter：被动元素技能进入 passiveSkills 且有有效 resolvedEffect', f.passiveSkills.map(s => s.name));
    ok(f.elementEffects.length > 0, '真实 createFighter：被动元素技能编译出常驻/触发效果', f.elementEffects.map(e => e.when + ':' + e.effectName));
    ok(cards.every(c => c.name !== '品质稀有技能'), '被动技能不占行动卡池', cards.map(c => c.name));
}

/* ---------- 6. 动作基础词条在真实战斗里产生 action-affix 且效果生效 ---------- */
{
    const heroCards = units.hero.skills;
    const preSpec = heroCards.find(s => s.name === '预攻架势');
    const swiftSpec = heroCards.find(s => s.name === '迅捷步法');
    const atkSpec = heroCards.find(s => s.name === '测试炎击');
    const heroA = bigHero({ skills: [preSpec, atkSpec] });
    const heroB = bigHero({ skills: [swiftSpec, atkSpec] });
    const stA = createBattle({ allies: [heroA], enemies: [mkEnemy(1)], seed: 'affix-compare' });
    const hA = stA.allies[0];
    const rA1 = playCard(stA, hA, cardByName(stA, hA, '预攻架势'), []);
    ok(rA1.ok, '真实战斗：预攻动作技能可出牌', rA1);
    const affixEv = stA.events.find(e => e.kind === 'action-affix');
    ok(affixEv && affixEv.name === '预攻' && affixEv.level === 3 && affixEv.amount === ACTION_VALUES.预攻[2] && affixEv.skill === '预攻架势',
        '真实战斗：产生 action-affix 事件并带正确词条/等级/数值', affixEv);
    ok(hA.status.some(s => s.preAttack === ACTION_VALUES.预攻[2]), '真实战斗：预攻状态挂到施法者');
    const rA2 = playCard(stA, hA, cardByName(stA, hA, '测试炎击'), ['e1']);
    ok(rA2.ok, '真实战斗：预攻后的攻击技能可出牌', rA2);
    const hitA = stA.events.find(e => e.kind === 'hit' && e.skill === '测试炎击');
    ok(!!hitA, '真实战斗：攻击命中产生 hit 事件');
    ok(!hA.status.some(s => s.preAttack), '真实战斗：预攻状态被下次攻击消耗');
    const stB = createBattle({ allies: [heroB], enemies: [mkEnemy(1)], seed: 'affix-compare' });
    const hB = stB.allies[0];
    ok(playCard(stB, hB, cardByName(stB, hB, '迅捷步法'), []).ok, '真实战斗：迅捷动作技能可出牌');
    ok(Combat.statMods(hB).init > 0, '真实战斗：迅捷基础词条真的加到先攻', Combat.statMods(hB).init);
    ok(playCard(stB, hB, cardByName(stB, hB, '测试炎击'), ['e1']).ok, '真实战斗：对照攻击可出牌');
    const hitB = stB.events.find(e => e.kind === 'hit' && e.skill === '测试炎击');
    ok(!!hitB && hitA, '真实战斗：两次攻击都命中（同种子同掷骰）');
    const expectA = Math.round(hitB.parts.base * (1 + ACTION_VALUES.预攻[2] / 100));
    ok(Math.abs(hitA.parts.base - expectA) <= 1, '真实战斗：预攻让下一次攻击基础伤害实际乘以 (1+词条值%)',
        { withAffix: hitA.parts.base, without: hitB.parts.base, expectA });

    // 治疗基础词条：真实回复生命
    const healSpec = {
        family: 'element', name: '回气术', kind: 'act', quality: '优良', attribute: 'int',
        coreFunction: '治疗', target: '自身', costMp: 50, costSp: 0,
        elements: [{ key: '水', level: 2 }, { key: '水', level: 2 }],
        affix: { name: '治疗', lv: 3 },
    };
    const hr = EL.resolveSkillSpec(healSpec);
    ok(hr.ok, '治疗动作技能校验通过', hr.errors);
    const stH = createBattle({
        allies: [bigHero({ hp: { cur: 1000, max: 500000 }, skills: [hr.card] })],
        enemies: [mkEnemy(1)], seed: 'affix-heal',
    });
    const hH = stH.allies[0];
    ok(playCard(stH, hH, cardByName(stH, hH, '回气术'), []).ok, '真实战斗：治疗动作技能可出牌');
    const healEv = stH.events.find(e => e.kind === 'action-affix' && e.name === '治疗');
    ok(healEv && healEv.amount === ACTION_VALUES.治疗[2] && healEv.heal === Math.round(500000 * ACTION_VALUES.治疗[2] / 100),
        '真实战斗：治疗基础词条按等级回复生命', healEv);
    ok(hH.hp.cur > 1000, '真实战斗：治疗确实回了血', hH.hp.cur);
}

/* ---------- 7. 装备生成 / 选择 / 换装 / 移除 ---------- */
function genEquip(step) {
    click({ 'data-cl': 'equip-open', 'data-key': HERO });
    ok(mount.innerHTML.includes('data-editor="equip"'), '打开装备生成面板：' + step.name);
    change({ 'data-cl': 'eq-field', 'data-f': 'name' }, step.name);
    change({ 'data-cl': 'eq-field', 'data-f': 'slot' }, step.slot);
    change({ 'data-cl': 'eq-field', 'data-f': 'quality' }, step.quality);
    change({ 'data-cl': 'eq-field', 'data-f': 'attribute' }, step.attribute);
    change({ 'data-cl': 'eq-field', 'data-f': 'form' }, step.form);
    for (const [f, v] of Object.entries(step.fields || {})) change({ 'data-cl': 'eq-field', 'data-f': f }, String(v));
    (step.elements || []).forEach(([key, lv], i) => {
        change({ 'data-cl': 'eq-elem-key', 'data-i': String(i) }, key);
        change({ 'data-cl': 'eq-elem-lv', 'data-i': String(i) }, String(lv));
    });
    click({ 'data-cl': 'eq-save' });
    ok(new RegExp('装备「' + step.name + '」已').test(mount.innerHTML), '生成装备「' + step.name + '」保存成功',
        errMsg(mount.innerHTML) || mount.innerHTML.match(/装备还不合规[^<]*|装备「[^」]*」已[^<]*/)?.[0]);
}

genEquip({
    name: '测试长剑', slot: 'weapon', quality: '稀有', attribute: 'str', form: '单手剑',
    fields: { atk: 150 }, elements: [['火', 3], ['火', 2], ['风', 2]],
});
ok(mount.innerHTML.includes('已装备') && mount.innerHTML.includes('攻击 +150'), '新武器自动装备并显示加成', mount.innerHTML.match(/已装备加成：[^<]*/)?.[0]);
genEquip({
    name: '测试重甲', slot: 'armor', quality: '稀有', attribute: 'con', form: '重甲',
    fields: { def: 150, resourceKind: 'hp', resourceVal: 800 }, elements: [['土', 2], ['土', 2], ['水', 2]],
});
ok(mount.innerHTML.includes('防御 +150') && mount.innerHTML.includes('HP +800'), '防具基础防御 + HP 生效', mount.innerHTML.match(/已装备加成：[^<]*/)?.[0]);
genEquip({
    name: '测试护符', slot: 'accessory', quality: '史诗', attribute: 'spi', form: '护符',
    fields: { checkAttr: 'spi', checkVal: 3 }, elements: [['冥', 4], ['冥', 4], ['风', 4], ['水', 4]],
});
ok(/精神检定 \+3/.test(mount.innerHTML), '饰品五维检定显示在加成里', mount.innerHTML.match(/已装备加成：[^<]*/)?.[0]);

// 装备编辑拒收：武器攻击超区间
{
    click({ 'data-cl': 'equip-open', 'data-key': HERO });
    change({ 'data-cl': 'eq-field', 'data-f': 'slot' }, 'weapon');
    change({ 'data-cl': 'eq-field', 'data-f': 'quality' }, '稀有');
    change({ 'data-cl': 'eq-field', 'data-f': 'name' }, '超区间武器');
    change({ 'data-cl': 'eq-field', 'data-f': 'atk' }, '99999');
    click({ 'data-cl': 'eq-save' });
    ok(/装备还不合规/.test(errMsg(mount.innerHTML)) && /武器攻击须为整数且在「稀有」区间 120–180/.test(errMsg(mount.innerHTML)),
        '装备基础数值超区间被拒（可读原因）', errMsg(mount.innerHTML));
    click({ 'data-cl': 'equip-cancel' });
}

units = startNow().units;
{
    const hero = units.hero;
    ok(hero.equip.length === 3, 'collectUnits：已选 3 件装备进入 equip 数组', hero.equip.map(e => e.name));
    ok(hero.equip.map(e => e.slot).join(',') === 'weapon,armor,accessory', 'equip 数组覆盖武器/防具/饰品各一件', hero.equip.map(e => e.slot));
    ok(hero.equip.every(e => e.resolvedEffect && e.resolvedEffect.valid === true), 'equip 每件都带有效 resolvedEffect');
    ok(hero.equip.map(e => e.resolvedEffect.carrier).join(',') === 'weapon,armor,accessory', 'equip 载体映射正确', hero.equip.map(e => e.resolvedEffect.carrier));
    ok(hero.equip[0].baseText === '［攻击：150］', '武器基础数值写入卡片', hero.equip[0].baseText);
    ok(hero.equip[1].baseText === '［防御：150］［HP：+800］', '防具基础数值写入卡片（防御 + 一条 HP）', hero.equip[1].baseText);
    ok(hero.equip[2].baseText === '［精神检定：+3］', '饰品五维检定写入卡片', hero.equip[2].baseText);
    ok(hero.atk === 65 + 150, 'collectUnits：武器攻击叠加到角色攻击', hero.atk);
    ok(hero.def === 65 + 150, 'collectUnits：防具防御叠加到角色防御', hero.def);
    ok(hero.hp.max === 1373 + 800, 'collectUnits：防具 HP 叠加到生命上限', hero.hp.max);
    ok(hero.mp.max === 1000 && hero.sp.max === 1250, 'collectUnits：未加 MP/SP 时资源保持原值', [hero.mp.max, hero.sp.max]);
    ok(hero.lex.some(x => x.id === 'CHECKUP_PER' && x.value === 3), 'collectUnits：饰品检定转成 check_up 词条', hero.lex);
    ok(hero.attrs.str === 5 && hero.attrs.spi === 4, '装备不直接改五维（协议：五维不得直接加成）', hero.attrs);

    // 真实 createFighter + 真实战斗
    const f = createFighter({ ...hero, side: 'ally', pos: 1, hit: 1000 });
    ok(f.atk === 215 && f.def === 215 && f.hp.max === 2173, '真实 createFighter：基础攻防/生命按装备生效', { atk: f.atk, def: f.def, hp: f.hp.max });
    ok(Combat.attrBonus(f, 'spi') === 3, '真实 createFighter：饰品精神检定进入 attrBonus', Combat.attrBonus(f, 'spi'));
    const statics = f.status.filter(s => s.permanent);
    ok(statics.some(s => s.mods && s.mods.hit > 0), '装备元素常驻：武器 staticHit 生效');
    ok(statics.some(s => s.thornsPct > 0), '装备元素常驻：防具 staticThorns 生效');
    ok(statics.some(s => s.mods && (s.mods.eva > 0 || s.mods.resist > 0)), '装备元素常驻：饰品 staticEva/staticResist 生效');
    ok(f.elementTriggers.onHit.some(t => t.sourceName === '测试长剑'), '装备触发：武器 onHit 触发挂上');
    ok(f.elementTriggers.onHit.some(t => t.sourceName === '测试护符'), '装备触发：饰品 onHit 触发挂上');
    ok(f.elementTriggers.onAttacked.some(t => t.sourceName === '测试重甲'), '装备触发：防具 onAttacked 触发挂上');
    ok(f.equip.length === 3 && f.equip.every(e => e.hasElementData), '真实 createFighter：equip 保留元素数据');

    const atkSpec = units.hero.skills.find(s => s.name === '测试炎击');
    // 7.1 真实战斗：武器 onHit 灼烧 + 饰品 onHit 寒意触发，且基础攻击更高
    const st = createBattle({ allies: [{ ...hero, hit: 1000, skills: [atkSpec] }], enemies: [mkEnemy(1)], seed: 'equip-hit' });
    const h = st.allies[0];
    ok(playCard(st, h, cardByName(st, h, '测试炎击'), ['e1']).ok, '真实战斗（带装备）：攻击技能可出牌');
    const e1 = findFighter(st, 'e1');
    ok(e1.status.some(s => s.id === 'elem-burn'), '真实战斗：武器 onHit 触发给敌人挂上灼烧', e1.status.map(s => s.id));
    ok(e1.status.some(s => s.id === 'elem-chill'), '真实战斗：饰品 onHit 触发给敌人挂上寒意', e1.status.map(s => s.id));
    ok(st.events.some(e => e.kind === 'element-trigger' && e.when === 'onHit' && e.sourceName === '测试长剑'), '真实战斗：产生武器 onHit 的 element-trigger 事件');
    const hitEquipped = st.events.find(e => e.kind === 'hit' && e.skill === '测试炎击');

    const baseHero = {
        ...hero, hit: 1000, atk: 65, def: 65, lex: [], equip: [], skills: [atkSpec],
    };
    const stBase = createBattle({ allies: [baseHero], enemies: [mkEnemy(1)], seed: 'equip-hit' });
    const hb = stBase.allies[0];
    ok(playCard(stBase, hb, cardByName(stBase, hb, '测试炎击'), ['e1']).ok, '真实战斗（无装备）：攻击技能可出牌');
    const hitBase = stBase.events.find(e => e.kind === 'hit' && e.skill === '测试炎击');
    ok(hitEquipped && hitBase && hitEquipped.parts.base > hitBase.parts.base,
        '真实战斗：武器攻击基础让实际伤害更高', { equip: hitEquipped?.parts.base, base: hitBase?.parts.base });

    // 7.2 真实战斗：防具受击护盾 + 防御让承伤更低
    const claw = { name: '爪击', kind: 'atk', power: 50, pct: 1, target: '单体敌方', quality: '普通', tags: ['力量', '单体敌方', '核心功能：伤害'] };
    const enemySpec = mkEnemy(1, { skills: [claw], atk: 0, def: 0 });
    const stDef = createBattle({ allies: [{ ...hero, hit: 0 }], enemies: [enemySpec], seed: 'equip-def' });
    advanceTo(stDef, 'e1');
    ok(playCard(stDef, currentFighter(stDef), cardByName(stDef, currentFighter(stDef), '爪击'), ['hero']).ok, '真实战斗：敌人攻击可出牌（带装备）');
    const incomingEquipped = stDef.events.find(e => e.kind === 'hit' && e.actorId === 'e1' && e.targetId === 'hero');
    const heroDef = findFighter(stDef, 'hero');
    ok(stDef.events.some(e => e.kind === 'element-trigger' && e.when === 'onAttacked' && e.sourceName === '测试重甲'),
        '真实战斗：受击触发防具 onAttacked');
    ok(heroDef.shield > 0, '真实战斗：防具受击触发护盾', heroDef.shield);
    ok(heroDef.status.some(s => s.thornsPct > 0), '真实战斗：防具常驻反震在身');

    const stDefBase = createBattle({
        allies: [{ ...hero, hit: 0, atk: 65, def: 65, lex: [], equip: [] }],
        enemies: [mkEnemy(1, { skills: [claw], atk: 0, def: 0 })],
        seed: 'equip-def',
    });
    advanceTo(stDefBase, 'e1');
    ok(playCard(stDefBase, currentFighter(stDefBase), cardByName(stDefBase, currentFighter(stDefBase), '爪击'), ['hero']).ok, '真实战斗：敌人攻击可出牌（无装备）');
    const incomingBase = stDefBase.events.find(e => e.kind === 'hit' && e.actorId === 'e1' && e.targetId === 'hero');
    ok(incomingEquipped && incomingBase && Math.abs(incomingEquipped.value) < Math.abs(incomingBase.value),
        '真实战斗：装备后的防御/闪避让承受伤害更低', { equip: incomingEquipped?.value, base: incomingBase?.value });
}

// 7.3 生成第二把武器 → 换装 → 移除防具 → 卸下饰品
genEquip({
    name: '测试巨斧', slot: 'weapon', quality: '传说', attribute: 'str', form: '巨斧',
    fields: { atk: 900 }, elements: [['火', 5], ['火', 5], ['火', 5], ['风', 5], ['火', 5]],
});
ok(/该槽已有装备/.test(mount.innerHTML), '同槽已有装备时新装备不自动覆盖（提示可换装）');
// equipLib 索引：0 武器旧 1 防具 2 饰品 3 武器新
click({ 'data-cl': 'equip-toggle', 'data-key': HERO, 'data-i': '3' });
units = startNow().units;
{
    const hero = units.hero;
    ok(hero.equip.length === 3, '换装后仍只有 3 件（每槽最多一件）', hero.equip.map(e => e.name));
    ok(hero.equip.find(e => e.slot === 'weapon').name === '测试巨斧', '换装：武器槽换成新武器', hero.equip.map(e => e.name));
    ok(!hero.equip.some(e => e.name === '测试长剑'), '换装：旧武器被替换下阵');
    ok(hero.atk === 65 + 900, '换装后攻击按新武器重算', hero.atk);
}
click({ 'data-cl': 'equip-del', 'data-key': HERO, 'data-i': '1' });
units = startNow().units;
{
    const hero = units.hero;
    ok(hero.equip.length === 2 && !hero.equip.some(e => e.slot === 'armor'), '移除防具后 equip 只剩 2 件', hero.equip.map(e => e.name));
    ok(hero.def === 65 && hero.hp.max === 1373, '移除防具后防御/生命回到基础值', { def: hero.def, hp: hero.hp.max });
}
// 删除防具后 equipLib 索引：0 武器旧 1 饰品 2 武器新
click({ 'data-cl': 'equip-toggle', 'data-key': HERO, 'data-i': '1' });
units = startNow().units;
{
    const hero = units.hero;
    ok(hero.equip.length === 1 && hero.equip[0].name === '测试巨斧', '卸下饰品后只剩武器', hero.equip.map(e => e.name));
    ok(!hero.lex.some(x => x.id === 'CHECKUP_PER'), '卸下饰品后五维检定词条消失', hero.lex);
}

/* ---------- 8. 道具（消耗品）生成 / 选择 / 数量与本场次数 ---------- */
function genItem(step) {
    click({ 'data-cl': 'item-open', 'data-key': HERO });
    ok(mount.innerHTML.includes('data-editor="item"'), '打开道具生成面板：' + step.name);
    change({ 'data-cl': 'it-field', 'data-f': 'name' }, step.name);
    change({ 'data-cl': 'it-field', 'data-f': 'quality' }, step.quality);
    change({ 'data-cl': 'it-field', 'data-f': 'attribute' }, step.attribute);
    change({ 'data-cl': 'it-field', 'data-f': 'coreFunction' }, step.coreFunction);
    if (step.target) change({ 'data-cl': 'it-field', 'data-f': 'target' }, step.target);
    if (step.damageType) change({ 'data-cl': 'it-field', 'data-f': 'damageType' }, step.damageType);
    if (step.healKind) change({ 'data-cl': 'it-field', 'data-f': 'healKind' }, step.healKind);
    if (step.amount != null) change({ 'data-cl': 'it-field', 'data-f': 'amount' }, String(step.amount));
    if (step.uses != null) change({ 'data-cl': 'it-field', 'data-f': 'uses' }, String(step.uses));
    if (step.qty != null) change({ 'data-cl': 'it-field', 'data-f': 'qty' }, String(step.qty));
    (step.elements || []).forEach(([key, lv], i) => {
        change({ 'data-cl': 'it-elem-key', 'data-i': String(i) }, key);
        change({ 'data-cl': 'it-elem-lv', 'data-i': String(i) }, String(lv));
    });
    click({ 'data-cl': 'it-save' });
    ok(new RegExp('道具「' + step.name + '」已').test(mount.innerHTML), '生成道具「' + step.name + '」保存成功',
        errMsg(mount.innerHTML) || mount.innerHTML.match(/道具还不合规[^<]*|道具「[^」]*」已[^<]*/)?.[0]);
}

genItem({
    name: '测试冰爆瓶', quality: '稀有', attribute: 'int', coreFunction: '伤害', target: '单体敌方',
    damageType: '冰冷', amount: 500, uses: 2, qty: 3,
    elements: [['水', 3], ['水', 2], ['火', 3]],
});
ok(mount.innerHTML.includes('带入本场'), '新道具默认带入本场');
genItem({
    name: '测试回春药', quality: '优良', attribute: 'int', coreFunction: '治疗', target: '自身',
    healKind: 'hp', amount: 300, uses: 1, qty: 2,
    elements: [['水', 2], ['水', 2]],
});
genItem({
    name: '测试净心符', quality: '优良', attribute: 'spi', coreFunction: '功能', target: '自身',
    uses: 1, qty: 1,
    elements: [['冥', 2], ['冥', 2]],
});

// 道具编辑拒收：伤害超区间
{
    click({ 'data-cl': 'item-open', 'data-key': HERO });
    change({ 'data-cl': 'it-field', 'data-f': 'name' }, '超区间道具');
    change({ 'data-cl': 'it-field', 'data-f': 'quality' }, '普通');
    change({ 'data-cl': 'it-field', 'data-f': 'coreFunction' }, '伤害');
    change({ 'data-cl': 'it-field', 'data-f': 'attribute' }, 'int');
    change({ 'data-cl': 'it-field', 'data-f': 'amount' }, '9999');
    click({ 'data-cl': 'it-save' });
    ok(/道具还不合规/.test(errMsg(mount.innerHTML)) && /单次伤害须为整数且在「普通」区间 50–150/.test(errMsg(mount.innerHTML)),
        '道具基础数值超区间被拒（可读原因）', errMsg(mount.innerHTML));
    click({ 'data-cl': 'it-cancel' });
}

// 选择切换 + 列表数量/次数可调
click({ 'data-cl': 'item-toggle', 'data-key': HERO, 'data-i': '2' });
units = startNow().units;
ok(units.hero.items.length === 2 && !units.hero.items.some(x => x.name === '测试净心符'), '撤下的道具不进 items', units.hero.items.map(x => x.name));
click({ 'data-cl': 'item-toggle', 'data-key': HERO, 'data-i': '2' });
change({ 'data-cl': 'item-field', 'data-key': HERO, 'data-i': '0', 'data-f': 'uses' }, '1');
units = startNow().units;
ok(units.hero.items.find(x => x.name === '测试冰爆瓶').uses === 1, '列表里可调本场使用次数', units.hero.items.map(x => [x.name, x.uses]));
change({ 'data-cl': 'item-field', 'data-key': HERO, 'data-i': '0', 'data-f': 'uses' }, '2');
change({ 'data-cl': 'item-field', 'data-key': HERO, 'data-i': '0', 'data-f': 'qty' }, '3');
units = startNow().units;
{
    const hero = units.hero;
    ok(hero.items.length === 3, 'collectUnits：3 件道具进入 items', hero.items.map(x => x.name));
    const dmg = hero.items.find(x => x.name === '测试冰爆瓶');
    ok(dmg && dmg.item === true && dmg.kind === 'atk' && dmg.absoluteDamage === 500 && dmg.dmgType === '冰冷',
        '伤害道具卡形：item + absoluteDamage + 伤害类型', dmg && { kind: dmg.kind, abs: dmg.absoluteDamage, dt: dmg.dmgType });
    ok(dmg.uses === 2 && dmg.qty === 3 && dmg.count === 3, '伤害道具带数量与本场次数', { uses: dmg.uses, qty: dmg.qty });
    ok(dmg.resolvedEffect.valid === true && dmg.resolvedEffect.carrier === 'consumable', '道具带有效元素效果（载体 consumable）');
    ok(dmg.resolvedEffect.effectChain.every(e => e.numbers.directDamage === 0), '消耗品元素链 directDamage 恒为 0');
    const heal = hero.items.find(x => x.name === '测试回春药');
    ok(heal && heal.kind === 'heal' && heal.heal === 300 && heal.item === true, '治疗道具卡形：kind heal + heal 300', heal && { kind: heal.kind, heal: heal.heal });
    const func = hero.items.find(x => x.name === '测试净心符');
    ok(func && func.kind === 'act' && func.item === true && !(func.absoluteDamage > 0) && !(func.heal > 0), '纯功能道具卡形：kind act、无基础数值', func && { kind: func.kind });
    ok(func.uses === 1 && func.qty === 1, '道具默认数量与本场次数 = 1');

    // 真实卡池
    const f = createFighter({ ...hero, side: 'ally', pos: 1 });
    const cards = cardsOf(f);
    ok(['测试冰爆瓶', '测试回春药', '测试净心符'].every(n => cards.some(c => c.name === n)), '道具进入真实卡池', cards.map(c => c.name));
    const cDmg = cards.find(c => c.name === '测试冰爆瓶');
    ok(cDmg.item === true && cDmg.absoluteDamage === 500 && cDmg.uses === 2, '真实卡池：道具卡保留 item/absoluteDamage/uses');
}

// 8.1 真实战斗：出牌、用次扣减、无直接元素攻击伤害
{
    const dmgItem = units.hero.items.find(x => x.name === '测试冰爆瓶');
    const heroSpec = bigHero({
        attrs: { ...units.hero.attrs }, items: [dmgItem], skills: [],
        hp: { cur: 100000, max: 100000 },
    });
    const st = createBattle({ allies: [heroSpec], enemies: [mkEnemy(1)], seed: 'item-play' });
    const h = st.allies[0];
    const e1 = findFighter(st, 'e1');
    const beforeHp = e1.hp.cur;
    const r1 = playCard(st, h, cardByName(st, h, '测试冰爆瓶'), ['e1']);
    ok(r1.ok, '真实战斗：伤害道具可出牌', r1);
    ok(e1.hp.cur < beforeHp, '真实战斗：伤害道具按绝对值造成真实伤害', { before: beforeHp, after: e1.hp.cur });
    ok(st.events.some(e => e.kind === 'hit' && e.skill === '测试冰爆瓶'), '真实战斗：伤害道具走命中结算');
    ok(!st.events.some(e => e.kind === 'element-damage' && e.skill === '测试冰爆瓶'),
        '真实战斗：元素组合不追加直接攻击伤害');
    ok(e1.status.some(s => s.id === 'elem-burn') && e1.status.some(s => s.id === 'elem-chill'),
        '真实战斗：伤害道具的元素链只补状态（灼烧/寒意）', e1.status.map(s => s.id));
    ok(st.itemUses.includes('测试冰爆瓶'), '真实战斗：道具使用记入 itemUses');

    // 用次扣减：uses=2，第二次还能出，第三次被拒
    nextTurnTo(st, 'hero');
    const r2 = playCard(st, h, cardByName(st, h, '测试冰爆瓶'), ['e1']);
    ok(r2.ok, '真实战斗：第二次仍可出牌（本场次数 2）', r2);
    nextTurnTo(st, 'hero');
    const r3 = playCard(st, h, cardByName(st, h, '测试冰爆瓶'), ['e1']);
    ok(r3.ok === false && r3.reason === '本场次数已用完', '真实战斗：用满本场次数后被拒（用次扣减）', r3);
}

// 8.2 真实战斗：HP 回复道具真的回血
{
    const healItem = units.hero.items.find(x => x.name === '测试回春药');
    const heroSpec = bigHero({ hp: { cur: 500, max: 100000 }, items: [healItem], skills: [] });
    const st = createBattle({ allies: [heroSpec], enemies: [mkEnemy(1)], seed: 'item-heal' });
    const h = st.allies[0];
    const r = playCard(st, h, cardByName(st, h, '测试回春药'), []);
    ok(r.ok, '真实战斗：治疗道具可出牌', r);
    const healEv = st.events.find(e => e.kind === 'effect' && e.skill === '测试回春药');
    ok(healEv && healEv.heal === 300, '真实战斗：治疗道具基础回复 300 点（绝对值结算）', healEv);
    ok(h.hp.cur >= 800, '真实战斗：治疗道具真的回了血（含元素链追加回复）', h.hp.cur);
}

// 8.3 真实战斗：纯功能道具无数值也生效（标记/汲取），敌人不掉血
{
    const funcItem = units.hero.items.find(x => x.name === '测试净心符');
    const heroSpec = bigHero({ items: [funcItem], skills: [] });
    const st = createBattle({ allies: [heroSpec], enemies: [mkEnemy(1)], seed: 'item-func' });
    const h = st.allies[0];
    const e1 = findFighter(st, 'e1');
    const beforeHp = e1.hp.cur;
    const beforeSp = h.sp.cur;
    const r = playCard(st, h, cardByName(st, h, '测试净心符'), []);
    ok(r.ok, '真实战斗：纯功能道具可出牌', r);
    ok(e1.hp.cur === beforeHp, '真实战斗：纯功能道具不造成直接伤害');
    ok(st.events.some(e => e.kind === 'element-status' || e.kind === 'element' || e.kind === 'effect'),
        '真实战斗：纯功能道具的元素链生效', st.events.map(e => e.kind));
    ok(h.sp.cur >= beforeSp, '真实战斗：汲取类效果不改坏资源');
}

/* ---------- 9. 旧版词缀兼容回归 ---------- */
click({ 'data-cl': 'legacy-open', 'data-key': HERO, 'data-i': '-1' });
ok(mount.innerHTML.includes('旧版词缀组装器') && mount.innerHTML.includes('非当前协议'), '旧版词缀组装器在明确兼容入口打开');
change({ 'data-cl': 'skill-field', 'data-f': 'quality' }, '神话');
ok(mount.innerHTML.includes('正好 <b>6</b> 条词条'), '旧版：神话要求 6 条词条');
ok(mount.innerHTML.includes('最多 <b>3</b> 句效果'), '旧版：神话最多 3 句效果');
click({ 'data-cl': 'line-add' });
click({ 'data-cl': 'skill-save' });
ok(mount.innerHTML.includes('这个技能还不合规'), '旧版：只挂 1 条词条时神话技能存不下');
click({ 'data-cl': 'skill-random' });
ok(!mount.innerHTML.includes('这个技能还不合规'), '旧版：随机组装后合规');
click({ 'data-cl': 'skill-save' });
ok(mount.innerHTML.includes('已保存') && mount.innerHTML.includes('6 条词条 / 3 句效果'), '旧版：合规技能保存成功并显示 6 条词条 / 3 句效果');

// 旧版手动拼一条两词条的效果句
click({ 'data-cl': 'legacy-open', 'data-key': HERO, 'data-i': '-1' });
change({ 'data-cl': 'skill-field', 'data-f': 'name' }, '木桩重击');
change({ 'data-cl': 'skill-field', 'data-f': 'quality' }, '优良');
click({ 'data-cl': 'line-add' });
click({ 'data-cl': 'lex-add', 'data-li': '0' });
ok(mount.innerHTML.includes('这一句已满 2 条'), '旧版：一条效果行最多 2 条词条');
ok(/同名/.test(mount.innerHTML), '旧版：同名词条被拒（协议：同件技能内不得重名）');
const ids = optionsFor('优良', 'skill').filter(o => o.range).map(o => o.id);
let fixed = false;
for (const id of ids) {
    change({ 'data-cl': 'lex-id', 'data-li': '0', 'data-xi': '1' }, id);
    if (!mount.innerHTML.includes('cl-err')) { fixed = true; break; }
}
ok(fixed, '旧版：换一条不冲突的词条后这一句合规');
click({ 'data-cl': 'skill-save' });
ok(mount.innerHTML.includes('已保存'), '旧版：优良（2 条词条 / 1 句）手动拼装成功');

units = startNow().units;
{
    const legacy = units.hero.skills.filter(s => s.family !== 'element');
    ok(legacy.length === 2, '旧版技能进入开战数据', legacy.map(s => s.name));
    const myth = legacy.find(s => s.quality === '神话');
    ok(myth && myth.lex && myth.lex.length === 6, '旧版神话技能带 6 条词条', myth && myth.lex);
    const manual = legacy.find(s => s.name === '木桩重击');
    ok(manual && manual.lex.length === 2, '旧版手拼技能带 2 条词条', manual && manual.lex);
    const f = createFighter({ ...units.hero, side: 'ally', pos: 1 });
    const cards = cardsOf(f);
    const mine = cards.find(c => c.name === myth.name);
    ok(!!mine && mine.lex.length === 6, '真实引擎读到旧版 6 条词条', mine && mine.lex.length);
    ok(cards.some(c => c.name === '木桩重击'), '真实引擎读到旧版手拼技能');
    // 元素技能与旧版技能可以共存
    ok(cards.some(c => c.name === '测试炎击'), '新旧技能在同一卡池共存');
}

/* ---------- 10. 设置页入口 ---------- */
{
    const here = dirname(fileURLToPath(import.meta.url));
    const settingsSource = readFileSync(join(here, '..', 'ui', 'settings_view.js'), 'utf8');
    ok(settingsSource.includes('战斗测试'), '设置页有「战斗测试」入口文案');
    ok(settingsSource.includes('openCombatLab'), '设置页按钮接到测试页');
    ok(!settingsSource.includes('startTestBattle'), '设置页不再直接开测试战斗（改为测试页里点）');
    ok(/元素编辑面板|元素组合协议/.test(settingsSource) && !/技能按协议用词条拼/.test(settingsSource),
        '设置页文案已更新为当前元素组合协议（不再称旧词缀为当前协议）');
    ok(/旧版兼容测试/.test(settingsSource), '设置页说明提到旧版兼容测试入口');
}

{
    const capped=randomParty({atk:6,act:6,passive:4},'max');
    ok(capped.allies[0].skills.length===8,'快速模拟服从正式档案和敌人信号的八技能上限');
    for(const ally of EL.QUALITIES){
        const cfg={ally,enemy:ally,friends:6,temps:4,foes:9,groups:2,atk:3,act:2,passive:2,items:3};
        const one=randomParty(cfg,'mobile');
        ok(JSON.stringify(one)===JSON.stringify(randomParty(cfg,'mobile')),ally+' 固定种子复现');
        for(const u of one.allies.concat(one.enemies)){
            const total=TALENTS.find(t=>t.label===u.talent).total;
            ok(qualityOfLevel(u.level)===ally&&Math.max(...Object.values(u.attrs))<=attrCapOf(u.level)
                &&attrSum(u.attrs)===total+u.level-1+5*Math.floor((u.level-1)/4),ally+' 等级、五维预算和上限');
            ok(u.hpMax===poolsFor(u.attrs,u.level).hp&&u.atk===0&&u.def===0,ally+' 裸身资源不含重复装备');
            ok(u.skills.length===7&&u.skills.filter(x=>x.kind==='passive').length===2&&u.skills.every(x=>EL.resolveSkillSpec(x).ok)
                &&u.equipLib.length===3&&u.itemLib.length===3,ally+' 独立技能装备道具');
        }
    }
    openCombatLab(ctx);
    for(const [f,value] of Object.entries({ally:'稀有',enemy:'神话',friends:6,temps:4,foes:9,groups:2,size:7})){
        handlers.change({target:{dataset:{cl:'quick',f},value}});
    }
    click({'data-cl':'roll-start'});
    const {allies,enemies}=started.units;
    ok(allies.length===10&&enemies.length===9&&enemies[0].clusterSize===7&&enemies[2].clusterSize===1,'随机开战包含独立集群位置');
    const h=createFighter(allies[0]);
    ok(h.passiveSkills.length===1&&h.skills.length===4&&h.equip.length===3&&h.items.length===2,'随机产生的配置进入引擎');
    const hp=poolsFor(h.attrs,h.level).hp+EL.equipBonusOf(allies[0].equip).hp;
    ok(h.hp.max===hp,'防具生命只加一次');
    for(const [cur,count,attacks] of [[100,5,3],[80,4,3],[79,4,2],[50,3,2],[49,3,1],[1,1,1],[0,0,0]]){
        const info=clusterInfo({clusterSize:5,hp:{cur,max:100}});
        ok(info.alive===count&&info.attacks===attacks,'集群血量阈值 '+cur,info);
    }
    const st=createBattle({seed:'pack',allies:[{id:'p',hp:{max:100000},hit:500,attrs:{agi:100}}],enemies:[{id:'g',clusterSize:5,hp:{max:100000}}]});
    const g=st.enemies[0],p=st.allies[0];
    st.order=[p,g];st.turnIndex=0;st.activeId=p.id;
    const card={kind:'atk',target:'enemy',name:'斩击',power:80,quality:'稀有',clusterRange:4};
    const r=playCard(st,p,card,[g.id]);
    ok(r.ok&&st.events.some(x=>x.parts?.range===6),'范围4命中五人集群按六倍基础伤害结算',st.events.slice(-1));
    skipTurn(st);
    for(let i=1;i<=3;i++)ok(playCard(st,g,card,[p.id]).ok&&g.slots.attack===(i===3),'集群第 '+i+' 击');
    ok(!playCard(st,g,card,[p.id]).ok,'禁止集群第四击');
}

console.log(`战斗测试页：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 战斗测试页：元素技能 / 动作基础词条 / 装备 / 道具 → 真实战斗生效，旧版词缀兼容回归通过');
