/**
 * tools/test_star_card_model.mjs
 * 正式共享星纹模型（ui/star_card_model.js）回归：
 *   - 真实攻击/动作/史诗领域/神话技能 → 稳定 StarCard
 *   - 不同品质/多元素、MP/SP 真实消耗、真实描述与动作基础词条
 *   - 长中文、缺字段/旧卡、非法元素/越级不崩且不伪装有效
 *   - 同一标题不同技能不串卡；稳定 ID 状态/可用态按 id 更新
 *   - 不出现演示 STARCARDS / use / 数组下标身份
 */
import {
    buildStarCard,
    buildStarCards,
    starCardId,
    findStarCard,
    countStarCards,
    createStarCardState,
    STAR_CARD_SLOTS,
} from '../ui/star_card_model.js';
import { resolveElements } from '../src/element_resolver.js';
import { readSkills } from '../core/party.js';

let pass = 0, fail = 0;
const failures = [];
function ok(condition, message, detail) {
    if (condition) { pass++; }
    else { fail++; failures.push(message + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))); }
}
function hasAll(text, needles, message) {
    const missing = needles.filter((needle) => !String(text).includes(needle));
    ok(missing.length === 0, message, missing);
}

/** 构造接近引擎 normalizeCard 输出的真实技能夹具（元素效果来自正式 resolveElements）。 */
function makeSkill(spec = {}) {
    const {
        name, quality = '', kind = 'atk', elements = '',
        coreFunction, targetMode, attr, cost, power, desc = '',
        effectText = '', tags = [], basicAffix, promotion, resolvedEffect: provided,
        extra = {},
    } = spec;
    let resolvedEffect = provided;
    if (!resolvedEffect && elements) {
        const carrier = kind === 'atk' ? 'attack'
            : kind === 'passive' ? 'passive'
                : kind === 'item' ? 'consumable' : 'action';
        try {
            resolvedEffect = resolveElements({
                elements, rarity: quality || undefined, attribute: attr,
                coreFunction, carrier, targetMode, promotion,
            });
        } catch (_) {
            resolvedEffect = null;
        }
    }
    const skill = {
        name, quality, kind, elements,
        power, desc, effectText, tags,
        targetMode, target: targetMode,
        resolvedEffect,
        ...extra,
    };
    if (cost !== undefined) skill.cost = cost;
    if (basicAffix !== undefined) skill.basicAffix = basicAffix;
    if (promotion !== undefined) skill.promotion = promotion;
    if (attr) skill.attr = attr;
    return skill;
}

const attackSkill = makeSkill({
    name: '雷焰霜行', quality: '稀有', kind: 'atk', elements: 'Ⅲ火 Ⅲ风 Ⅲ水',
    coreFunction: '伤害', targetMode: '3名敌方', cost: { mp: 0, sp: 24 }, power: 180,
    desc: '引雷成焰，霜风随行，连斩三名敌人。',
    effectText: '对［3名敌方］造成［100%锐风伤害］',
    tags: ['力量', '3名敌方', '核心功能：伤害', '威力：180'],
    extra: { use: { damage: 9999, heal: 8888, shield: 7777, statusNames: ['演示状态'] } },
});
const actionSkill = makeSkill({
    name: '霜暴回廊', quality: '稀有', kind: 'act', elements: 'Ⅲ风 Ⅲ水 Ⅱ水',
    coreFunction: '控制', targetMode: '3名敌方', cost: { mp: 18, sp: 0 },
    desc: '霜风在回廊里折返，拖慢敌人的脚步。',
    effectText: '基础词条：［Ⅲ预攻］',
    tags: ['敏捷', '3名敌方', '核心功能：控制'],
});
const domainSkill = makeSkill({
    name: '凝霜领域', quality: '史诗', kind: 'act', elements: 'Ⅳ水 Ⅳ水 Ⅳ水 Ⅳ水',
    coreFunction: '控制', targetMode: '全体敌方', cost: { mp: 40, sp: 0 },
    desc: '冰霜自脚下蔓延，封住整片战场。',
    effectText: '基础词条：［Ⅳ招架］',
    tags: ['智力', '全体敌方', '核心功能：控制'],
});
const mythicAttackSkill = makeSkill({
    name: '燎原·裂空终权', quality: '神话', kind: 'atk',
    elements: 'Ⅵ火 Ⅵ水 Ⅴ冥 Ⅵ风 Ⅴ土 Ⅵ火',
    coreFunction: '伤害', targetMode: '全体敌方', cost: { mp: 0, sp: 60 }, power: 999,
    desc: '赤焰裂天，万法终归于权。',
    effectText: '对［全体敌方］造成［100%灼热伤害］',
    tags: ['力量', '全体敌方', '核心功能：伤害', '威力：999'],
});
const mythicAuthoritySkill = makeSkill({
    name: '无光权柄', quality: '神话', kind: 'act', elements: 'Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥',
    coreFunction: '减益', targetMode: '全体敌方', cost: { mp: 80, sp: 0 },
    desc: '幽冥吞没光线，只余无声权柄。',
    effectText: '基础词条：［Ⅵ预攻］',
    promotion: '权柄',
    tags: ['精神', '全体敌方', '核心功能：减益'],
});
const commonSkill = makeSkill({
    name: '火星点', quality: '普通', kind: 'atk', elements: 'Ⅰ火',
    coreFunction: '伤害', targetMode: '单体敌方', cost: { mp: 5, sp: 0 }, power: 30,
    desc: '指尖弹出一粒火星。',
    effectText: '对［单体敌方］造成［100%灼热伤害］',
    tags: ['力量', '单体敌方', '核心功能：伤害', '威力：30'],
});
const passiveSkill = makeSkill({
    name: '霜息', quality: '稀有', kind: 'passive', elements: 'Ⅲ水 Ⅲ水 Ⅲ水',
    coreFunction: '功能', desc: '呼吸之间凝出一层薄霜。',
    effectText: '［常驻］受到攻击时获得少量护盾。',
    tags: ['被动', '智力'],
    extra: { passive: true },
});
const productionSkill = {
    name: '炼金术', quality: '普通', type: '生产', craftOnly: true,
    tags: ['生产', '炼金', '部位：消耗品'],
    desc: '把材料炼成可用的药膏。',
};

/* ------------------------------ 1) 真实攻击牌 ------------------------------ */
const attack = buildStarCard(attackSkill, { id: 'hero-1' });
ok(!!attack, '真实攻击技能应生成 StarCard');
ok(attack.slot === 'attack' && attack.typeLabel === 'ATTACK' && attack.typeCn === '攻击技能', '攻击牌类型来自真实 kind', attack.slot);
ok(attack.quality === '稀有' && attack.qualityKnown, '攻击牌品质来自真实字段');
ok(attack.cost.mp === 0 && attack.cost.sp === 24 && attack.cost.known, '攻击牌 SP 真实消耗', attack.cost);
ok(attack.power === 180 && attack.powerKnown, '攻击牌威力读真实 power，不取派生伤害', attack.power);
ok(attack.resolved && attack.resolved.valid === true, '攻击牌真实 ResolvedEffect 有效');
ok(attack.resolved.effectChain.length === 2, '3 元素攻击牌应有 2 段组合词条', attack.resolved?.effectChain?.length);
ok(attack.elements.length === 3 && attack.elementText === 'Ⅲ火 Ⅲ风 Ⅲ水', '攻击牌元素构成真实', attack.elementText);
ok(attack.targetMode === 'threeEnemies' && attack.targetText === '3 名敌方', '攻击牌目标真实', attack.targetMode);
ok(attack.desc === attackSkill.desc, '描述使用真实描述字段');
ok(attack.effectLines[0] === '对［3名敌方］造成［100%锐风伤害］', '攻击效果行保留真实基础倍率段', attack.effectLines);
ok(attack.attribute === '力量' && attack.coreFunction === '伤害', '关联属性/核心功能来自真实数据');
ok(attack.id.startsWith('hero-1:'), 'id 由 ownerId + 技能键组成', attack.id);
ok(!('use' in attack), '模型不携带演示 use 字段');
ok(!JSON.stringify(attack).includes('9999'), '演示 use 伤害不得进入模型');
ok(JSON.parse(JSON.stringify(attack)).id === attack.id, '模型可 JSON 序列化（供 postMessage）');
const attackAgain = buildStarCard(attackSkill, { id: 'hero-1' });
ok(attackAgain.id === attack.id, '相同真实输入重复构建 id 稳定');
const attackOtherOwner = buildStarCard(attackSkill, { id: 'hero-2' });
ok(attackOtherOwner.id !== attack.id && attackOtherOwner.id.startsWith('hero-2:'), '不同 owner 生成不同稳定 id');

/* ------------------------------ 2) 真实动作牌 + 基础词条 + MP 消耗 ------------------------------ */
const action = buildStarCard(actionSkill, { id: 'hero-1' });
ok(action.slot === 'action' && action.typeLabel === 'ACTION', '动作牌类型来自真实 kind');
ok(action.cost.mp === 18 && action.cost.sp === 0, '动作牌 MP 真实消耗', action.cost);
ok(action.power === 0, '动作牌不伪造威力');
ok(action.basicAffix && action.basicAffix.name === '预攻' && action.basicAffix.lv === 3 && action.basicAffix.value === 16,
    '动作基础词条读取真实等级与引擎数值', action.basicAffix);
ok(action.targetMode === 'threeEnemies', '动作牌目标真实');
ok(action.resolved && action.resolved.valid, '动作牌元素组合有效');
ok(action.resolved.effectChain.length === 2, '3 元素动作牌 2 段组合词条');
ok(action.degraded === false, '完整动作牌不应标降级', action.degradeNotes);

/* ------------------------------ 3) 史诗领域 / 神话 ------------------------------ */
const domain = buildStarCard(domainSkill, { id: 'hero-1' });
ok(domain.quality === '史诗', '领域牌品质为史诗');
ok(domain.rank === '领域' && domain.resolved?.rank === '领域', '四个同元素Ⅳ自动判定领域', domain.rank);
ok(domain.resolved.effectChain.length === 3, '四元素领域应有 3 段组合词条', domain.resolved?.effectChain?.length);
ok(domain.elements.filter((e) => e.key === '水' && e.level === 4).length === 4, '领域元素来自真实四水Ⅳ');
ok(domain.elementText === 'Ⅳ水 Ⅳ水 Ⅳ水 Ⅳ水', '领域元素文本真实', domain.elementText);

const mythicAttack = buildStarCard(mythicAttackSkill, { id: 'hero-1' });
ok(mythicAttack.quality === '神话' && mythicAttack.slot === 'attack', '神话攻击牌字段真实');
ok(mythicAttack.resolved.effectChain.length === 5, '6 元素神话应有 5 段组合词条', mythicAttack.resolved?.effectChain?.length);
ok(mythicAttack.elements.length === 6, '6 元素全部保留', mythicAttack.elements.length);
ok(mythicAttack.power === 999 && mythicAttack.cost.sp === 60, '神话攻击牌威力/消耗真实');

const authority = buildStarCard(mythicAuthoritySkill, { id: 'hero-1' });
ok(authority.quality === '神话' && authority.rank === '权柄', '纯六元素神话带晋升标记判定权柄', authority.rank);
ok(authority.resolved.effectChain.length === 5, '纯六元素权柄 5 段词条');
ok(authority.promotion === '权柄', '保留真实晋升标记');
ok(authority.domain && authority.domainName !== undefined, '保留真实领域信息');

/* ------------------------------ 4) 不同品质 / 多元素 / 双资源 ------------------------------ */
const common = buildStarCard(commonSkill, { id: 'hero-1' });
ok(common.quality === '普通' && common.slot === 'attack', '普通品质攻击牌');
ok(common.resolved && common.resolved.valid && common.resolved.effectChain.length === 0, '单元素普通牌无组合链但仍有效');
ok(common.legacy === false && common.elementText === 'Ⅰ火', '单元素牌不是旧卡且元素真实');
ok(common.cost.mp === 5, '普通牌 MP 消耗真实');

const dualCostSkill = makeSkill({
    name: '双耗试验牌', quality: '普通', kind: 'atk', elements: 'Ⅰ火',
    coreFunction: '伤害', targetMode: '单体敌方', cost: { mp: 12, sp: 7 }, power: 30,
    desc: '同时消耗 MP 与 SP 的动作。', effectText: '对［单体敌方］造成［100%灼热伤害］',
    tags: ['力量', '单体敌方', '核心功能：伤害', '威力：30'],
});
const dual = buildStarCard(dualCostSkill, { id: 'hero-1' });
ok(dual.cost.mp === 12 && dual.cost.sp === 7 && dual.cost.mpKnown && dual.cost.spKnown, 'MP/SP 双消耗都能读取', dual.cost);

/* ------------------------------ 5) 长中文 ------------------------------ */
const longName = '九天玄霜炽焰裂空终焉裁决之权柄';
const longDesc = '在极北的霜原尽头，被遗忘的祭司把最后一缕星辉封入冰晶，等待有人重新念出那段早已失传的祷文，让寒潮与烈焰一同回应。'.repeat(3);
const longSkill = makeSkill({
    name: longName, quality: '传说', kind: 'atk', elements: 'Ⅴ火 Ⅴ风 Ⅴ水 Ⅳ土 Ⅴ冥',
    coreFunction: '伤害', targetMode: '全体敌方', cost: { mp: 0, sp: 40 }, power: 620,
    desc: longDesc, effectText: '对［全体敌方］造成［100%幽冥伤害］',
    tags: ['精神', '全体敌方', '核心功能：伤害', '威力：620'],
});
const longCard = buildStarCard(longSkill, { id: 'hero-1' });
ok(longCard.name === longName && longCard.desc === longDesc, '长中文名称与描述完整保留');
ok(longCard.resolved && longCard.resolved.valid, '长中文技能解析不崩');
ok(longCard.id === buildStarCard(longSkill, { id: 'hero-1' }).id, '长中文技能 id 稳定');

/* ------------------------------ 6) 缺字段 / 旧卡 ------------------------------ */
const emptyCard = buildStarCard({}, { id: 'hero-1' });
ok(!!emptyCard && emptyCard.name === '未命名技能', '空技能对象降级为未命名技能而不抛错');
ok(emptyCard.slot === 'unknown' && emptyCard.typeLabel === 'SKILL', '缺类型降级为 unknown', emptyCard.slot);
ok(emptyCard.legacy === true && emptyCard.degraded === true, '空对象标记旧卡与降级');
hasAll(emptyCard.degradeNotes.join('；'), ['缺少品质', '缺少描述', '旧卡'], '空对象降级原因写清');

const oldSkill = {
    name: '霜华', kind: 'act', quality: '普通',
    desc: '旧角色卡的霜华技能。', effectText: '对敌方造成少量伤害。',
    lex: [{ id: 'FLAT_DMG', lv: 2 }],
    tags: ['攻击'],
};
const oldCard = buildStarCard(oldSkill, { id: 'hero-1' });
ok(oldCard.legacy === true && oldCard.resolved === null && oldCard.elementValid === false, '旧卡无元素数据按 legacy 处理', oldCard.resolved);
ok(oldCard.elements.length === 0 && oldCard.elementText === '', '旧卡不伪造元素');
ok(oldCard.degradeNotes.some((n) => n.includes('旧卡')), '旧卡降级原因包含旧卡说明', oldCard.degradeNotes);
ok(oldCard.legacy === true && oldCard.name === '霜华' && oldCard.desc === '旧角色卡的霜华技能。', '旧卡保留真实可用字段');

const noDescSkill = makeSkill({
    name: '缺描述牌', quality: '稀有', kind: 'atk', elements: 'Ⅲ火 Ⅲ风 Ⅲ水',
    coreFunction: '伤害', targetMode: '3名敌方', cost: { mp: 0, sp: 20 }, power: 150,
    desc: '', effectText: '对［3名敌方］造成［100%灼热伤害］',
    tags: ['力量', '3名敌方', '核心功能：伤害', '威力：150'],
});
const noDesc = buildStarCard(noDescSkill, { id: 'hero-1' });
ok(noDesc.desc === '' && noDesc.missing.includes('描述') && noDesc.degraded, '缺描述写清降级原因', noDesc.degradeNotes);

const noCostSkill = makeSkill({
    name: '缺消耗牌', quality: '稀有', kind: 'atk', elements: 'Ⅲ火 Ⅲ风 Ⅲ水',
    coreFunction: '伤害', targetMode: '3名敌方', cost: undefined, power: 150,
    desc: '缺消耗的测试牌。', effectText: '对［3名敌方］造成［100%灼热伤害］',
    tags: ['力量', '3名敌方', '核心功能：伤害', '威力：150'],
});
const noCost = buildStarCard(noCostSkill, { id: 'hero-1' });
ok(noCost.cost.known === false && noCost.missing.includes('消耗') && noCost.degradeNotes.some((n) => n.includes('缺少消耗')),
    '缺消耗明确降级而不是写成免费', noCost.cost);

const stringCard = buildStarCard('只有名字的旧技能', { id: 'hero-1' });
ok(!!stringCard && stringCard.name === '只有名字的旧技能' && stringCard.legacy === true, '字符串旧技能也能降级展示');

const nullCard = buildStarCard(null, { id: 'hero-1' });
ok(nullCard === null, '空输入返回 null 而不是抛错');

/* ------------------------------ 7) 非法元素 / 越级不崩且不伪装有效 ------------------------------ */
const illegalTextSkill = {
    name: '非法元素牌', quality: '稀有', kind: 'atk',
    elements: 'Ⅶ火 Ⅲ风 Ⅲ水', cost: { mp: 0, sp: 10 }, power: 100,
    desc: '元素等级越界的测试牌。', effectText: '对［3名敌方］造成［100%灼热伤害］',
};
const illegalText = buildStarCard(illegalTextSkill, { id: 'hero-1' });
ok(!!illegalText && illegalText.resolved && illegalText.resolved.valid === false, '非法元素文本标记无效而不崩', illegalText.resolved);
ok(illegalText.legacy === true && !!illegalText.elementError, '非法元素按 legacy 处理并保留错误原因', illegalText.elementError);
ok(illegalText.elementText === '', '非法元素不生成有效元素文本');

const unknownElementSkill = {
    name: '未知元素牌', quality: '稀有', kind: 'atk',
    elements: [{ key: '电', level: 2 }, { key: '风', level: 2 }, { key: '水', level: 2 }],
    cost: { mp: 0, sp: 10 }, power: 100, desc: '未知元素测试。', effectText: '对［3名敌方］造成伤害',
};
const unknownElement = buildStarCard(unknownElementSkill, { id: 'hero-1' });
ok(unknownElement.resolved.valid === false && unknownElement.elementError.includes('元素') === true,
    '未知元素不崩且不伪装有效', unknownElement.elementError);

const overLevelSkill = makeSkill({
    name: '越级牌', quality: '稀有', kind: 'atk', elements: 'Ⅳ火 Ⅳ风 Ⅳ水',
    coreFunction: '伤害', targetMode: '3名敌方', cost: { mp: 0, sp: 10 }, power: 120,
    desc: '元素等级超过稀有品质上限。', effectText: '对［3名敌方］造成［100%灼热伤害］',
    tags: ['力量', '3名敌方', '核心功能：伤害', '威力：120'],
});
// 强制不预置 resolvedEffect，走模型自己的解析降级路径
overLevelSkill.resolvedEffect = null;
overLevelSkill.elements = 'Ⅳ火 Ⅳ风 Ⅳ水';
const overLevel = buildStarCard(overLevelSkill, { id: 'hero-1' });
ok(overLevel.resolved.valid === false && /品质上限|等级/.test(overLevel.elementError || ''), '越级元素降级并说明原因', overLevel.elementError);
ok(overLevel.legacy === true, '越级元素按 legacy 处理');

const badResolvedSkill = makeSkill({
    name: '预置失败牌', quality: '史诗', kind: 'atk', elements: '', cost: { mp: 4, sp: 0 }, power: 50,
    desc: '带无效解析结果的旧数据。', effectText: '造成伤害',
    resolvedEffect: { type: 'ResolvedEffect', valid: false, error: '元素组合未识别：测试错误', effectChain: [] },
});
const badResolved = buildStarCard(badResolvedSkill, { id: 'hero-1' });
ok(badResolved.resolved.valid === false && badResolved.elementError.includes('测试错误'), '预置失败解析结果保留错误原因');

const badResolvedElements = makeSkill({
    name: '解析元素损坏牌', quality: '稀有', kind: 'atk', elements: '', cost: { mp: 0, sp: 10 }, power: 60,
    desc: '解析结果里带未知元素。', effectText: '造成伤害',
    resolvedEffect: {
        type: 'ResolvedEffect', valid: true, effectId: 'element.bad', name: '坏组合',
        elements: [{ key: '电', level: 2 }], effectChain: [],
        levelSum: 2, attribute: '力量', targetMode: 'enemy',
    },
});
const badResolvedElementsCard = buildStarCard(badResolvedElements, { id: 'hero-1' });
ok(badResolvedElementsCard.resolved.valid === false && badResolvedElementsCard.elementError.includes('未知元素'),
    'resolvedEffect 中未知元素被拒绝而不是当真', badResolvedElementsCard.elementError);

/* ------------------------------ 8) 同一标题不同技能不串卡 ------------------------------ */
const sameNameA = makeSkill({
    name: '同名技能', quality: '稀有', kind: 'atk', elements: 'Ⅲ火 Ⅲ风 Ⅲ水',
    coreFunction: '伤害', targetMode: '3名敌方', cost: { mp: 0, sp: 15 }, power: 160,
    desc: '同名技能 A：攻击形态。', effectText: '对［3名敌方］造成［100%灼热伤害］',
    tags: ['力量', '3名敌方', '核心功能：伤害', '威力：160'],
});
const sameNameB = makeSkill({
    name: '同名技能', quality: '史诗', kind: 'act', elements: 'Ⅳ土 Ⅳ土 Ⅳ水 Ⅳ水',
    coreFunction: '治疗', targetMode: '全体友方', cost: { mp: 30, sp: 0 },
    desc: '同名技能 B：动作形态。', effectText: '基础词条：［Ⅱ治疗］',
    tags: ['体质', '全体友方', '核心功能：治疗'],
});
const cardA = buildStarCard(sameNameA, { id: 'hero-1' });
const cardB = buildStarCard(sameNameB, { id: 'hero-1' });
ok(cardA.id !== cardB.id, '同一标题不同技能生成不同稳定 id', [cardA.id, cardB.id]);
ok(cardA.slot === 'attack' && cardB.slot === 'action', '同一标题不同类型不会串卡');
ok(cardA.quality === '稀有' && cardB.quality === '史诗', '同一标题不同品质不会串卡');
ok(cardA.resolved.effectChain.map((e) => e.name).join('>') !== cardB.resolved.effectChain.map((e) => e.name).join('>'),
    '同一标题不同组合链不会串卡');
ok(buildStarCard(sameNameA, { id: 'hero-1' }).id === cardA.id && buildStarCard(sameNameB, { id: 'hero-1' }).id === cardB.id,
    '同名两张牌重复构建 id 各自稳定');
ok(findStarCard([cardA, cardB], cardB.id) === cardB && findStarCard([cardA, cardB], cardA.id) === cardA,
    '按稳定 id 查找同名卡不会错位');
ok(starCardId(sameNameA, { id: 'hero-1' }) === cardA.id, 'starCardId 与 buildStarCard 一致');

/* ------------------------------ 9) 被动 / 生产牌 ------------------------------ */
const passive = buildStarCard(passiveSkill, { id: 'hero-1' });
ok(passive.slot === 'passive' && passive.typeLabel === 'PASSIVE' && passive.typeCn === '被动技能', '被动技能类型来自真实数据');
ok(passive.active === false, '被动技能不标记为主动');
ok(passive.targetKnown === false && !passive.missing.includes('目标'), '被动技能不虚报目标缺失');
ok(passive.basicAffix === null, '被动技能不套动作基础词条');

const production = buildStarCard(productionSkill, { id: 'hero-1' });
ok(production.slot === 'production' && production.typeLabel === 'CRAFT' && production.typeCn === '生产技能', '生产技能类型来自真实数据');
ok(production.legacy === true && production.degraded === false, '生产技能无战斗元素但不误报降级', production.degradeNotes);

/* ------------------------------ 10) 真实卡池数量 / 分类计数 / 状态 ------------------------------ */
const pool = buildStarCards([attackSkill, actionSkill, domainSkill, passiveSkill, productionSkill, commonSkill], { id: 'hero-1' });
ok(pool.length === 6 && new Set(pool.map((c) => c.id)).size === 6, '真实卡池按输入动态构建（不写死演示六张）');
const counts = countStarCards(pool);
ok(counts.all === 6 && counts.attack === 2 && counts.action === 2 && counts.passive === 1 && counts.production === 1,
    '分类计数由真实卡池实时统计', counts);
const smallPool = buildStarCards([attackSkill, actionSkill, actionSkill], { id: 'hero-1' });
ok(smallPool.length === 2, '重复的同一技能按稳定 id 去重，不复制错位');
const smallCounts = countStarCards(smallPool);
ok(smallCounts.all === 2 && smallCounts.attack === 1 && smallCounts.action === 1, '小卡池计数随真实数据变化', smallCounts);
ok(STAR_CARD_SLOTS.includes('passive') && STAR_CARD_SLOTS.includes('production'), '公开槽位常量完整');

const state = createStarCardState(pool);
ok(state.getSelected() === null, '初始无选中');
ok(state.setSelected(cardA.id) === null || state.getCards().some((c) => c.id === cardA.id), '不存在的 id 不会让选中态错位');
const targetCard = state.getCards().find((c) => c.name === '霜暴回廊');
ok(state.setSelected(targetCard.id) === targetCard.id && state.getSelectedCard().id === targetCard.id, '选中态按稳定 id 保存');
state.updateAvailability([{ id: targetCard.id, disabled: true, reason: 'MP 不足' }]);
ok(state.isAvailable(targetCard.id) === false && state.unavailableReason(targetCard.id) === 'MP 不足', '资源可用态按稳定 id 更新');
const visibleActions = state.visibleCards('action');
ok(visibleActions.every((c) => c.slot === 'action') && visibleActions.some((c) => c.id === targetCard.id),
    '筛选子集变化不改变选中 id');
ok(state.getSelected() === targetCard.id, '筛选后选中 id 保持不变');
state.setCards(pool.filter((c) => c.name !== '霜暴回廊'));
ok(state.getSelected() === null, '卡池移除已选卡后选中态清空而不是指向别人的卡');
ok(state.isAvailable(targetCard.id) === true && state.getAvailability(targetCard.id).disabled === false,
    '被移除卡的可用态清理');
state.setSelected(cardB.id);
state.updateAvailability([{ id: cardB.id, disabled: false, reason: '' }]);
ok(state.isAvailable(cardB.id) === true, '可用态可恢复');

/* ------------------------------ 11) 真实 readSkills 结构夹具 ------------------------------ */
const realMember = {
    技能: {
        '赤焰回廊': {
            品质: '稀有',
            类型: '主动',
            消耗: '动作：16 MP',
            标签: ['力量', '3名敌方', '核心功能：伤害'],
            效果: ['基础词条：［Ⅲ预攻］', '元素：Ⅲ火 Ⅲ风 Ⅲ水'],
            描述: '真实协议字段形状的动作技能。',
        },
    },
};
const realSkills = readSkills(realMember);
const realCards = buildStarCards(realSkills, { id: 'hero-real' });
ok(realCards.length === 1, '真实 readSkills 输出可生成 StarCard', realCards.length);
const realCard = realCards[0];
ok(realCard.name === '赤焰回廊' && realCard.quality === '稀有', '真实技能名与品质保留');
ok(realCard.slot === 'action' && realCard.cost.mp === 16, '真实协议消耗动作 16 MP', { slot: realCard.slot, cost: realCard.cost });
ok(realCard.basicAffix && realCard.basicAffix.name === '预攻' && realCard.basicAffix.lv === 3 && realCard.basicAffix.value === 16,
    '真实协议基础词条解析成功', realCard.basicAffix);
ok(realCard.resolved && realCard.resolved.valid && realCard.resolved.effectChain.length === 2,
    '真实协议元素行触发真实解析链', realCard.resolved?.effectChain?.length);
ok(realCard.targetMode === 'threeEnemies' && realCard.targetText === '3 名敌方', '真实协议标签目标解析成功');
ok(realCard.desc === '真实协议字段形状的动作技能。', '真实协议描述保留');
ok(realCard.degraded === false, '完整真实协议技能不标降级', realCard.degradeNotes);

/* ------------------------------ 12) 无演示假设 ------------------------------ */
const allText = JSON.stringify(pool);
ok(!allText.includes('STARCARDS'), '模型输出不含 STARCARDS');
ok(!allText.includes('演示角色') && !allText.includes('霜骨守卫') && !allText.includes('林言'), '模型不含演示角色/敌人');
ok(!Object.prototype.hasOwnProperty.call(attackSkill, 'cardTypeByTitle'), '输入不被标题映射污染');

console.log(`共享星纹模型测试：${pass} 通过 / ${fail} 失败`);
if (fail) {
    failures.forEach((line) => console.log('  [FAIL] ' + line));
    process.exit(1);
}
console.log('✅ ui/star_card_model.js：真实技能→稳定 StarCard，缺字段/旧卡/非法元素均降级');
