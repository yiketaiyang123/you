/**
 * tools/test_star_card_view.mjs
 * 正式共享星纹视图/展示层回归：
 *   - faceHtml / briefHtml / detailHtml 三种输出消费同一真实 StarCard
 *   - 卡面沿用 battle_runes.js + 已定样式；右框简明与完整数值链分层
 *   - 真实消耗/威力/基础词条/描述/元素/组合链；长中文、缺字段/旧卡/非法元素降级
 *   - 同名不同技能不串卡；按稳定 id 更新按钮选中/可用态
 *   - 展示展示文档运行时从当前卡生成，无参考页锚点/固定六按钮/下标；srcdoc 防脚本注入
 *   - 稳定 ID 消息协议与宿主控制器
 */
import {
    faceHtml,
    briefHtml,
    detailHtml,
    faceButtonHtml,
    updateCardButton,
    findCardButton,
    updateCardButtons,
    starCardAriaLabel,
    formatCost,
    escapeHtml,
    escapeAttr,
} from '../ui/star_card_view.js';
import {
    buildStarCard,
    buildStarCards,
    createStarCardState,
} from '../ui/star_card_model.js';
import {
    buildStarDisplayDoc,
    buildStarDisplayParts,
    starDisplayMessage,
    starDisplayModalHTML,
    createStarDisplay,
    backLabelForSource,
    STAR_DISPLAY_IDS,
    STAR_DISPLAY_FRAME_SANDBOX,
} from '../ui/star_display_frame.js';
import { STAR_CARD_CSS, STAR_DISPLAY_CSS } from '../ui/star_card_style.js';
import { resolveElements } from '../src/element_resolver.js';
import { createContext, runInContext } from 'node:vm';

let pass = 0, fail = 0;
const failures = [];
function ok(condition, message, detail) {
    if (condition) pass++;
    else { fail++; failures.push(message + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))); }
}
function contains(text, needle, message) {
    ok(String(text).includes(needle), message, needle);
}
function excludes(text, needle, message) {
    ok(!String(text).includes(needle), message, needle);
}
function countOf(text, needle) {
    return String(text).split(needle).length - 1;
}

/** 从 srcdoc 文档中截出唯一静态脚本，用于验证脚本本身不含卡文本。 */
function extractDisplayScript(doc) {
    const match = /<script>([\s\S]*?)<\/script>/.exec(String(doc));
    return match ? match[1] : '';
}

/** 简易事件目标桩：记录监听，可在测试里手动 dispatch。 */
function makeEventTarget() {
    const handlers = new Map();
    return {
        handlers,
        addEventListener(type, fn) {
            if (!handlers.has(type)) handlers.set(type, []);
            handlers.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const list = handlers.get(type);
            if (!list) return;
            const i = list.indexOf(fn);
            if (i >= 0) list.splice(i, 1);
        },
        dispatch(type, event) {
            for (const fn of (handlers.get(type) || []).slice()) fn(event);
        },
        count() {
            let n = 0;
            for (const list of handlers.values()) n += list.length;
            return n;
        },
    };
}

/** 在 Node 沙箱里执行展示文档的静态脚本（模拟 allow-scripts、opaque origin 下的通信协议）。 */
function runStarDisplayScript(script, starId) {
    const messages = [];
    const listeners = new Map();
    const stage = { innerHTML: '' };
    const detail = { innerHTML: '' };
    const root = {
        getAttribute(name) { return name === 'data-star-id' ? starId : null; },
        querySelector(selector) {
            if (selector === '[data-star-stage]') return stage;
            if (selector === '[data-star-detail]') return detail;
            return null;
        },
    };
    const parent = {
        postMessage(message, targetOrigin) { messages.push({ message, targetOrigin }); },
    };
    const win = {
        parent,
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
    };
    const document = { getElementById(id) { return id === 'starDisplayRoot' ? root : null; } };
    const context = createContext({ window: win, document, console });
    runInContext(script, context, { timeout: 2000 });
    return {
        messages,
        stage,
        detail,
        parent,
        dispatch(type, event) {
            for (const fn of (listeners.get(type) || []).slice()) fn(event);
        },
    };
}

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
const mythicSkill = makeSkill({
    name: '燎原·裂空终权', quality: '神话', kind: 'atk',
    elements: 'Ⅵ火 Ⅵ水 Ⅴ冥 Ⅵ风 Ⅴ土 Ⅵ火',
    coreFunction: '伤害', targetMode: '全体敌方', cost: { mp: 0, sp: 60 }, power: 999,
    desc: '赤焰裂天，万法终归于权。',
    effectText: '对［全体敌方］造成［100%灼热伤害］',
    tags: ['力量', '全体敌方', '核心功能：伤害', '威力：999'],
});
const commonSkill = makeSkill({
    name: '火星点', quality: '普通', kind: 'atk', elements: 'Ⅰ火',
    coreFunction: '伤害', targetMode: '单体敌方', cost: { mp: 5, sp: 0 }, power: 30,
    desc: '指尖弹出一粒火星。',
    effectText: '对［单体敌方］造成［100%灼热伤害］',
    tags: ['力量', '单体敌方', '核心功能：伤害', '威力：30'],
});
const longSkill = makeSkill({
    name: '九天玄霜炽焰裂空终焉裁决之权柄', quality: '传说', kind: 'atk',
    elements: 'Ⅴ火 Ⅴ风 Ⅴ水 Ⅳ土 Ⅴ冥',
    coreFunction: '伤害', targetMode: '全体敌方', cost: { mp: 0, sp: 40 }, power: 620,
    desc: '在极北的霜原尽头，被遗忘的祭司把最后一缕星辉封入冰晶。'.repeat(6),
    effectText: '对［全体敌方］造成［100%幽冥伤害］',
    tags: ['精神', '全体敌方', '核心功能：伤害', '威力：620'],
});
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
const oldSkill = {
    name: '霜华', kind: 'act', quality: '普通',
    desc: '旧角色卡的霜华技能。', effectText: '对敌方造成少量伤害。',
    lex: [{ id: 'FLAT_DMG', lv: 2 }],
    tags: ['攻击'],
};

const attack = buildStarCard(attackSkill, { id: 'hero-1' });
const action = buildStarCard(actionSkill, { id: 'hero-1' });
const domain = buildStarCard(domainSkill, { id: 'hero-1' });
const mythic = buildStarCard(mythicSkill, { id: 'hero-1' });
const common = buildStarCard(commonSkill, { id: 'hero-1' });
const longCard = buildStarCard(longSkill, { id: 'hero-1' });
const passive = buildStarCard(passiveSkill, { id: 'hero-1' });
const production = buildStarCard(productionSkill, { id: 'hero-1' });
const oldCard = buildStarCard(oldSkill, { id: 'hero-1' });
const sameA = buildStarCard(sameNameA, { id: 'hero-1' });
const sameB = buildStarCard(sameNameB, { id: 'hero-1' });

/* ------------------------------ 1) 卡面沿用已定星纹语言 ------------------------------ */
const attackFace = faceHtml(attack);
contains(attackFace, 'star-card', '攻击牌使用星纹卡面');
contains(attackFace, '◇　A T T A C K　◇', '攻击牌顶标 ATTACK');
contains(attackFace, 'vr-crest', '有效元素牌调用 battle_runes.crest');
contains(attackFace, 'vr-strip', '有效元素牌调用 battle_runes.strip');
contains(attackFace, 'data-n="3"', '卡面元素数量来自真实元素数');
contains(attackFace, '雷焰霜行', '卡面显示真实技能名');
contains(attackFace, '火 Ⅲ', '卡面铭文含真实元素等级');
contains(attackFace, 'sc-name', '卡面名字类存在');
excludes(attackFace, 'STARCARDS', '卡面不引用演示 STARCARDS');
excludes(attackFace, 'data-card-index', '卡面不使用数组下标身份');
excludes(attackFace, '9999', '卡面不出现演示 use 伤害');

const actionFace = faceHtml(action);
contains(actionFace, '◇　A C T I O N　◇', '动作牌顶标 ACTION');
contains(actionFace, 'vr-crest', '动作牌使用元素章纹');
const domainFace = faceHtml(domain);
contains(domainFace, 'data-n="4"', '领域四元素卡面 n=4');
contains(domainFace, '水 Ⅳ', '领域卡面铭文含真实四水Ⅳ');
const mythicFace = faceHtml(mythic);
contains(mythicFace, 'data-n="6"', '六元素神话卡面 n=6');
contains(mythicFace, '◇　A T T A C K　◇', '六元素攻击牌顶标仍来自真实类型');
const commonFace = faceHtml(common);
contains(commonFace, 'data-n="1"', '单元素普通牌 n=1');
contains(commonFace, 'vr-crest', '单元素普通牌仍使用真实章纹');
contains(commonFace, '火 Ⅰ', '普通牌铭文真实');

const passiveFace = faceHtml(passive);
contains(passiveFace, '◇　P A S S I V E　◇', '被动牌顶标 PASSIVE，不套攻击/动作');
excludes(passiveFace, 'A T T A C K', '被动牌不伪装攻击牌');
excludes(passiveFace, 'A C T I O N', '被动牌不伪装动作牌');
const productionFace = faceHtml(production);
contains(productionFace, '◇　C R A F T　◇', '生产牌顶标 CRAFT');
excludes(productionFace, 'A T T A C K', '生产牌不伪装攻击牌');

const longFace = faceHtml(longCard);
contains(longFace, 'class="sc-name long xlong"', '长中文技能名加长名类');
contains(longFace, longCard.name, '长中文名称完整显示在卡面');
ok(escapeHtml(longCard.name) === longFace.match(/<span class="sc-name[^>]*>([^<]*)<\/span>/)?.[1],
    '卡面名字经过转义后输出');

const oldFace = faceHtml(oldCard);
excludes(oldFace, 'vr-crest', '旧卡不画元素章纹');
excludes(oldFace, 'vr-strip', '旧卡不画元素条');
contains(oldFace, '旧卡', '旧卡卡面明确显示旧卡降级');
contains(oldFace, 'star-card--degraded', '旧卡卡面带降级标记');
contains(oldFace, '◇　A C T I O N　◇', '旧卡动作技能仍显示真实类型');
excludes(oldFace, 'FLAT_DMG', '旧卡卡面不显示的旧 lex 名称不冒充元素');

const emptyFace = faceHtml(null);
contains(emptyFace, '没有技能卡', '空卡面不抛错并给出说明');

/* ------------------------------ 2) 简明右框（不混完整数值链） ------------------------------ */
const attackBrief = briefHtml(attack);
contains(attackBrief, '雷焰霜行', '右框显示真实名');
contains(attackBrief, '品质：', '右框含品质');
contains(attackBrief, '稀有', '右框品质真实');
contains(attackBrief, '类型：', '右框含类型');
contains(attackBrief, '主动', '右框类型真实');
contains(attackBrief, '消耗：', '右框含消耗');
contains(attackBrief, '［攻击：24 SP］', '右框显示真实 SP 消耗');
contains(attackBrief, '［力量］', '右框标签含真实关联属性');
contains(attackBrief, '［3 名敌方］', '右框标签含真实目标');
contains(attackBrief, '［核心功能：伤害］', '右框标签含真实核心功能');
contains(attackBrief, '［威力：180］', '右框威力取真实 power，不取派生伤害');
excludes(attackBrief, '威力：9999', '右框不出现演示 use 伤害');
excludes(attackBrief, '9999', '右框不出现假 use 数值');
contains(attackBrief, '组合词条：', '右框含组合词条行');
const expectedChain = attack.resolved.effectChain.map((e) => e.name).join(' → ');
contains(attackBrief, expectedChain, '右框组合词条只列真实名称链');
contains(attackBrief, '效果：', '右框含效果');
contains(attackBrief, '对［3名敌方］造成［100%锐风伤害］', '右框效果使用真实基础倍率段');
contains(attackBrief, '元素：', '右框含元素');
contains(attackBrief, 'Ⅲ火 Ⅲ风 Ⅲ水', '右框元素来自真实元素行');
contains(attackBrief, '描述：', '右框含描述');
contains(attackBrief, attackSkill.desc, '右框描述使用真实叙事字段');
excludes(attackBrief, 'chain-row', '简明右框不铺完整数值链');
excludes(attackBrief, '预算', '简明右框不显示完整预算数值链');

const actionBrief = briefHtml(action);
contains(actionBrief, '类型：', '动作牌右框含类型');
contains(actionBrief, '主动', '动作牌类型为主动');
contains(actionBrief, '［动作：18 MP］', '动作牌显示真实 MP 消耗');
contains(actionBrief, '基础词条：［Ⅲ预攻］（16）', '动作牌右框显示真实基础词条与引擎数值');
excludes(actionBrief, '威力：', '动作牌不显示威力');

const domainBrief = briefHtml(domain);
contains(domainBrief, '位格：', '领域牌右框含位格标记');
contains(domainBrief, '领域', '领域牌位格为领域');
contains(domainBrief, '史诗', '领域牌品质真实');
const mythicBrief = briefHtml(mythic);
contains(mythicBrief, '神话', '神话牌品质真实');
contains(mythicBrief, '威力：999', '神话攻击牌威力真实');
contains(mythicBrief, mythic.resolved.effectChain.map((e) => e.name).join(' → '), '神话六元素组合名称链真实');
const commonBrief = briefHtml(common);
contains(commonBrief, '普通', '普通牌品质真实');
contains(commonBrief, '组合词条：', '普通牌右框仍含组合词条行');
contains(commonBrief, '—', '单元素普通牌组合词条为 — 而不是编造');
contains(commonBrief, 'Ⅰ火', '普通牌元素真实');
excludes(commonBrief, 'chain-row', '普通牌右框不铺完整链');
const passiveBrief = briefHtml(passive);
contains(passiveBrief, '被动', '被动牌右框类型为被动');
excludes(passiveBrief, '威力：', '被动牌不显示威力');
excludes(passiveBrief, '消耗：［', '被动牌不显示主动消耗格式');

/* ------------------------------ 3) 完整星纹数值链 ------------------------------ */
const attackDetail = detailHtml(attack);
contains(attackDetail, 'star-detail-doc', '完整展示根节点存在');
contains(attackDetail, 'ATTACK', '完整展示含真实类型标签');
contains(attackDetail, '雷焰霜行', '完整展示含真实名');
contains(attackDetail, '元素构成', '完整展示含元素构成');
contains(attackDetail, '等级和', '完整展示含等级和');
contains(attackDetail, '段组合词条', '完整展示含段数事实');
contains(attackDetail, '威力 180', '完整展示威力取真实 power');
contains(attackDetail, '消耗 ［攻击：24 SP］', '完整展示含真实消耗');
ok(countOf(attackDetail, 'class="chain-row"') === 2, '完整展示链段数与真实 effectChain 一致', countOf(attackDetail, 'class="chain-row"'));
contains(attackDetail, '预算', '完整展示保留真实预算');
contains(attackDetail, attack.resolved.effectChain[0].name, '完整展示含真实链名');
const firstOp = attack.resolved.effectChain[0].ops?.[0];
if (firstOp) contains(attackDetail, firstOp.name || firstOp.id, '完整展示含真实操作名');
else ok(attack.resolved.effectChain.length > 0, '完整展示链含数据');
contains(attackDetail, '描述', '完整展示含描述区');
contains(attackDetail, attackSkill.desc, '完整展示描述真实');
contains(attackDetail, '效果字段', '完整展示含真实效果字段区');
contains(attackDetail, '对［3名敌方］造成［100%锐风伤害］', '完整展示保留真实效果行');

const actionDetail = detailHtml(action);
contains(actionDetail, '基础词条', '动作牌完整展示含基础词条区');
contains(actionDetail, '［Ⅲ预攻］', '动作牌完整展示显示真实基础词条');
contains(actionDetail, '数值 16', '动作牌完整展示显示基础词条真实数值');
contains(actionDetail, 'ACTION', '动作牌完整展示类型标签真实');
ok(countOf(actionDetail, 'class="chain-row"') === 2, '动作牌展示真实 2 段词条');
contains(actionDetail, '效果字段', '动作牌完整展示含真实效果字段');
contains(actionDetail, '基础词条：［Ⅲ预攻］', '动作牌完整展示保留原始效果行');

const domainDetail = detailHtml(domain);
contains(domainDetail, '领域', '领域牌完整展示显示位格');
ok(countOf(domainDetail, 'class="chain-row"') === 3, '领域牌完整展示 3 段词条');
contains(domainDetail, 'Ⅳ水', '领域牌完整展示显示真实元素');
const mythicDetail = detailHtml(mythic);
ok(countOf(mythicDetail, 'class="chain-row"') === 5, '神话六元素完整展示 5 段词条');
contains(mythicDetail, '威力 999', '神话攻击牌完整展示威力真实');
contains(mythicDetail, 'Ⅵ火', '神话完整展示元素真实');

const commonDetail = detailHtml(common);
ok(countOf(commonDetail, 'class="chain-row"') === 0, '普通单元素无组合链，不伪造 chain-row');
contains(commonDetail, '单元素', '普通单元素展示解析器说明');
contains(commonDetail, '威力 30', '普通牌威力真实');

/* ------------------------------ 4) 长中文 / 缺字段 / 旧卡 / 非法元素 ------------------------------ */
const longDetail = detailHtml(longCard);
contains(longDetail, longCard.name, '长中文名称完整显示');
contains(longDetail, longCard.desc, '长中文描述完整保留');
ok(longDetail.includes('在极北的霜原尽头'), '长中文描述进入完整展示');
contains(briefHtml(longCard), longCard.name, '长中文名称进入简明右框');

const oldBrief = briefHtml(oldCard);
contains(oldBrief, '旧卡：未声明元素', '旧卡右框明确说明无元素数据');
contains(oldBrief, '降级与未提供字段', '旧卡右框有降级提示');
contains(oldBrief, '霜华', '旧卡右框保留真实名');
const oldDetail = detailHtml(oldCard);
contains(oldDetail, '旧卡：未声明元素组合', '旧卡完整展示说明无组合链');
excludes(oldDetail, 'class="chain-row"', '旧卡完整展示不伪造效果链');
contains(oldDetail, '旧角色卡的霜华技能。', '旧卡完整展示保留真实描述');

const missingCard = buildStarCard({
    name: '缺字段牌', kind: 'atk', elements: 'Ⅲ火 Ⅲ风 Ⅲ水',
    cost: undefined, desc: '', effectText: '', power: 0,
}, { id: 'hero-1' });
const missingBrief = briefHtml(missingCard);
contains(missingBrief, '降级与未提供字段', '缺字段右框有降级说明');
contains(missingBrief, '缺少品质', '缺字段提示缺少品质');
contains(missingBrief, '缺少描述', '缺字段提示缺少描述');
contains(missingBrief, '缺少消耗', '缺字段提示缺少消耗');
const missingDetail = detailHtml(missingCard);
contains(missingDetail, '降级与未提供字段', '缺字段完整展示有降级说明');
contains(missingDetail, '缺少品质', '缺字段完整展示列出缺少品质');
const missingAria = starCardAriaLabel(missingCard);
contains(missingAria, '缺字段牌', '缺字段 aria-label 仍含完整技能名');
contains(missingAria, '降级：', '缺字段 aria-label 说明降级');

const illegalCard = buildStarCard({
    name: '非法元素牌', quality: '稀有', kind: 'atk',
    elements: 'Ⅶ火 Ⅲ风 Ⅲ水', cost: { mp: 0, sp: 10 }, power: 100,
    desc: '元素越界。', effectText: '对［3名敌方］造成［100%灼热伤害］',
}, { id: 'hero-1' });
const illegalFace = faceHtml(illegalCard);
contains(illegalFace, '元素未识别', '非法元素卡面明确提示未识别');
excludes(illegalFace, 'vr-crest', '非法元素不画有效章纹');
excludes(illegalFace, 'vr-strip', '非法元素不画有效元素条');
const illegalBrief = briefHtml(illegalCard);
contains(illegalBrief, '元素组合未识别：', '非法元素右框显示真实错误原因');
contains(illegalBrief, '降级与未提供字段', '非法元素右框显示降级');
const illegalDetail = detailHtml(illegalCard);
contains(illegalDetail, '元素组合未识别：', '非法元素完整展示显示真实错误');
excludes(illegalDetail, 'class="chain-row"', '非法元素完整展示不编造效果链');
const illegalAria = starCardAriaLabel(illegalCard);
contains(illegalAria, '元素组合未识别', '非法元素 aria-label 说明未识别');

const overLevelCard = buildStarCard({
    name: '越级牌', quality: '稀有', kind: 'atk',
    elements: 'Ⅳ火 Ⅳ风 Ⅳ水', cost: { mp: 0, sp: 10 }, power: 120,
    desc: '超过稀有品质上限。', effectText: '对［3名敌方］造成［100%灼热伤害］',
}, { id: 'hero-1' });
contains(briefHtml(overLevelCard), '元素组合未识别：', '越级元素右框显示真实原因');
excludes(faceHtml(overLevelCard), 'vr-crest', '越级元素不画章纹');
excludes(detailHtml(overLevelCard), 'class="chain-row"', '越级元素不编造链');

/* ------------------------------ 5) 所有不可信文本转义 ------------------------------ */
const evilSkill = makeSkill({
    name: '<img src=x onerror=alert(1)>',
    quality: '稀有', kind: 'atk', elements: 'Ⅲ火 Ⅲ风 Ⅲ水',
    coreFunction: '伤害', targetMode: '3名敌方', cost: { mp: 0, sp: 10 }, power: 100,
    desc: '<script>alert("desc")</script>',
    effectText: '对［3名敌方］造成［<b>100%</b>灼热伤害］',
    tags: ['力量', '3名敌方', '核心功能：伤害', '威力：100', '特性：<svg onload=alert(3)>'],
});
const evilCard = buildStarCard(evilSkill, { id: 'hero-1' });
const evilViews = {
    face: faceHtml(evilCard),
    brief: briefHtml(evilCard),
    detail: detailHtml(evilCard),
    button: faceButtonHtml(evilCard),
};
for (const [name, html] of Object.entries(evilViews)) {
    ok(!/<img\b/i.test(html), name + ' 不输出原始 img 标签');
    ok(!/<script\b/i.test(html), name + ' 不输出原始 script 标签');
    ok(!/<svg[^>]*\son\w+\s*=/i.test(html), name + ' 不输出恶意 svg 事件属性');
    ok(!/<(?:img|svg|script|b)\b[^>]*\son(?:error|load)\s*=/i.test(html), name + ' 不输出原始事件属性');
}
contains(evilViews.face, '&lt;img src=x onerror=alert(1)&gt;', '卡面转义恶意名称');
contains(evilViews.brief, '&lt;script&gt;alert(&quot;desc&quot;)&lt;/script&gt;', '右框转义恶意描述');
contains(evilViews.detail, '&lt;script&gt;', '完整展示转义恶意描述');
contains(evilViews.detail, '&lt;svg onload=alert(3)&gt;', '完整展示转义恶意标签');
contains(evilViews.button, '&lt;img', 'aria 文本在按钮属性中同样转义');
ok(escapeHtml('<&>"\'') === '&lt;&amp;&gt;&quot;&#39;', 'escapeHtml 覆盖五种字符');
contains(escapeAttr('a"b`c\nd'), '&quot;', 'escapeAttr 转义引号');
contains(escapeAttr('a\nb'), '&#10;', 'escapeAttr 转义控制字符');

/* ------------------------------ 6) 同名不同技能不串卡 / 稳定 ID 按钮更新 ------------------------------ */
const faceA = faceHtml(sameA), faceB = faceHtml(sameB);
const briefA = briefHtml(sameA), briefB = briefHtml(sameB);
const detailA = detailHtml(sameA), detailB = detailHtml(sameB);
ok(sameA.id !== sameB.id, '同名不同技能 id 不同');
ok(faceA !== faceB, '同名不同技能卡面不同');
ok(briefA !== briefB, '同名不同技能右框不同');
ok(detailA !== detailB, '同名不同技能完整展示不同');
contains(faceA, 'A T T A C K', '同名 A 使用真实攻击类型');
contains(faceB, 'A C T I O N', '同名 B 使用真实动作类型');
excludes(briefA, '基础词条', '同名 A 不串入 B 的基础词条');
excludes(briefB, '威力：160', '同名 B 不串入 A 的威力');
contains(faceButtonHtml(sameA), `data-star-id="${sameA.id}"`, '按钮以稳定 id 标记');
contains(faceButtonHtml(sameB), `data-star-id="${sameB.id}"`, '同名按钮 id 不同');
excludes(faceButtonHtml(sameA), 'data-card-index', '按钮不使用数组下标标记');
contains(faceButtonHtml(attack, { selected: true }), 'aria-pressed="true"', '选中态输出 aria-pressed=true');
contains(faceButtonHtml(attack, { selected: false }), 'aria-pressed="false"', '未选中输出 aria-pressed=false');
contains(faceButtonHtml(attack, { disabled: true, reason: 'SP 不足' }), 'data-star-reason="SP 不足"', '不可用态输出原因');
contains(faceButtonHtml(attack), 'aria-label="', '按钮含完整 aria-label');
contains(faceButtonHtml(attack), '雷焰霜行', 'aria-label 含真实技能名');

function makeButton(id) {
    const attrs = new Map([['data-star-id', id]]);
    const classes = new Set();
    return {
        setAttribute(key, value) { attrs.set(key, String(value)); },
        getAttribute(key) { return attrs.has(key) ? attrs.get(key) : null; },
        removeAttribute(key) { attrs.delete(key); },
        classList: {
            toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
        },
        hasClass(name) { return classes.has(name); },
        attrs,
    };
}
const buttonA = makeButton(sameA.id);
const buttonB = makeButton(sameB.id);
const rootStub = { querySelectorAll() { return [buttonA, buttonB]; } };
ok(updateCardButton(null, { selected: true }) === false, 'updateCardButton 空按钮安全返回 false');
updateCardButton(buttonA, { selected: true });
ok(buttonA.getAttribute('aria-pressed') === 'true' && buttonA.hasClass('on'), 'updateCardButton 设置选中态');
updateCardButton(buttonA, { selected: false, disabled: true, reason: 'MP 不足' });
ok(buttonA.getAttribute('aria-pressed') === 'false' && buttonA.hasClass('off'), 'updateCardButton 设置不可用态');
ok(buttonA.getAttribute('aria-disabled') === 'true' && buttonA.getAttribute('data-star-reason') === 'MP 不足',
    'updateCardButton 写入 aria-disabled 与原因');
ok(findCardButton(rootStub, sameB.id) === buttonB, 'findCardButton 按稳定 id 找到同名中的正确按钮');
ok(findCardButton(rootStub, '不存在') === null, 'findCardButton 未命中返回 null');
const updatedCount = updateCardButtons(rootStub, {
    selectedId: sameB.id,
    availability: [{ id: sameA.id, disabled: true, reason: 'SP 不足' }],
});
ok(updatedCount === 2, 'updateCardButtons 更新全部牌面按钮', updatedCount);
ok(buttonA.getAttribute('aria-pressed') === 'false' && buttonA.getAttribute('aria-disabled') === 'true'
    && buttonA.getAttribute('data-star-reason') === 'SP 不足', '同名 A 按自身 id 更新可用态');
ok(buttonB.getAttribute('aria-pressed') === 'true' && buttonB.getAttribute('aria-disabled') === 'false'
    && buttonB.hasClass('on'), '同名 B 按自身 id 更新选中态');
updateCardButtons(rootStub, { selectedId: null, availability: [{ id: sameA.id, disabled: false, reason: '' }] });
ok(buttonA.hasClass('off') === false && buttonA.getAttribute('data-star-reason') === null, '可用态可恢复并清除原因');

/* ------------------------------ 7) 展示文档运行时生成 + 防注入 + 稳定消息 ------------------------------ */
const attackDoc = buildStarDisplayDoc(attack);
contains(attackDoc, `data-star-id="${attack.id}"`, '展示文档带稳定 id');
contains(attackDoc, 'data-star-stage', '展示文档含运行时卡面容器');
contains(attackDoc, 'data-star-detail', '展示文档含运行时数值链容器');
contains(attackDoc, 'star-display-root', '展示文档含展示根节点');
contains(attackDoc, '雷焰霜行', '展示文档从当前真实卡生成');
contains(attackDoc, '对［3名敌方］造成［100%锐风伤害］', '展示文档含真实效果');
contains(attackDoc, '3 名敌方', '展示文档含真实目标文本');
contains(attackDoc, 'star-mandala', '有效元素卡展示外圈效果章纹容器');
contains(attackDoc, 'vr-mandala', '有效元素卡调用 battle_runes.mandala');
contains(attackDoc, '预算', '展示文档保留真实数值链预算');
contains(attackDoc, '@media(max-width:1024px)', '展示文档含窄屏上下布局');
contains(attackDoc, 'prefers-reduced-motion', '展示文档尊重减少动态');
excludes(attackDoc, 'ARCANA', '展示文档不依赖参考页 ARCANA 顶标');
excludes(attackDoc, 'STAR_TYPE_BY_TITLE', '展示文档不使用标题→类型映射');
excludes(attackDoc, 'let active=0', '展示文档不依赖参考页 active 锚点');
excludes(attackDoc, 'data.index', '展示文档不按下标定位');
excludes(attackDoc, 'STARCARDS', '展示文档不引用演示 STARCARDS');
contains(attackDoc, "'show-star'", '展示文档监听稳定 show-star 消息');
contains(attackDoc, "'star-ready'", '展示文档发送 star-ready');
contains(attackDoc, "'star-close'", '展示文档发送 star-close');
ok(countOf(attackDoc, '<script') === 1, '展示文档只有一枚受控脚本', countOf(attackDoc, '<script'));

const evilDoc = buildStarDisplayDoc(evilCard);
ok(countOf(evilDoc, '<script') === 1, '恶意字段不能注入额外 script 标签', countOf(evilDoc, '<script'));
excludes(evilDoc, '<script>alert(1)</script>', '恶意名称不产生可执行脚本');
excludes(evilDoc, '<img src=x', '恶意描述/名称不产生原始 img');
contains(evilDoc, '&lt;img src=x onerror=alert(1)&gt;', '展示文档转义恶意名称');
contains(evilDoc, '&lt;/script&gt;', '展示文档转义恶意 script 闭合');

const badIdCard = { ...attack, id: 'x" onload="alert(1)' };
const badIdDoc = buildStarDisplayDoc(badIdCard);
excludes(badIdDoc, ' onload="alert(1)"', '恶意 id 不能注入事件属性');
contains(badIdDoc, 'data-star-id="x&quot; onload=&quot;alert(1)"', '恶意 id 被属性转义');

const msg = starDisplayMessage(attack);
ok(msg.type === 'show-star', '消息类型为 show-star');
ok(msg.id === attack.id, '消息 id 为稳定卡牌 id');
ok(msg.card === attack, '消息携带完整 StarCard 模型');
ok(msg.html && typeof msg.html.star === 'string' && msg.html.detail === detailHtml(attack), '消息渲染片段运行时生成');
ok(Object.prototype.hasOwnProperty.call(msg, 'index') === false, '消息不使用数组下标');
ok(JSON.parse(JSON.stringify(msg)).id === attack.id, '消息可结构化序列化');
const msgAgain = starDisplayMessage(buildStarCard(attackSkill, { id: 'hero-1' }));
ok(msgAgain.id === msg.id, '同一技能再次打开消息 id 稳定');

ok(backLabelForSource('battle') === '← 返回交战', '交战返回按钮文字');
ok(backLabelForSource('role') === '← 返回角色档案', '角色档案返回按钮文字');
ok(backLabelForSource('char') === '← 返回角色', '角色页返回按钮文字');
const modalHtml = starDisplayModalHTML();
contains(modalHtml, `id="${STAR_DISPLAY_IDS.modal}"`, '展示层提供 starModal');
contains(modalHtml, `id="${STAR_DISPLAY_IDS.frame}"`, '展示层提供 starFrame');
contains(modalHtml, `id="${STAR_DISPLAY_IDS.side}"`, '展示层提供 starSideBody');
contains(modalHtml, `id="${STAR_DISPLAY_IDS.back}"`, '展示层提供 starBack');
contains(modalHtml, '← 返回交战', '展示层默认返回文字');
excludes(modalHtml, 'STARCARDS', '展示层标记不含演示卡');

/* 展示 iframe 沙箱：只允许 srcdoc 静态脚本，不授予同源权限 */
const iframeTag = /<iframe\b[^>]*>/.exec(modalHtml)?.[0] || '';
contains(iframeTag, `sandbox="${STAR_DISPLAY_FRAME_SANDBOX}"`, '展示 iframe 带预期 sandbox');
contains(iframeTag, 'sandbox="allow-scripts"', '展示 iframe sandbox 值为 allow-scripts');
excludes(iframeTag, 'allow-same-origin', '展示 iframe 不授予 allow-same-origin');
excludes(iframeTag, 'allow-top-navigation', '展示 iframe 不允许顶层导航');
excludes(iframeTag, 'allow-popups', '展示 iframe 不允许弹窗');
excludes(iframeTag, 'allow-forms', '展示 iframe 不授予表单权限');
ok(STAR_DISPLAY_FRAME_SANDBOX === 'allow-scripts', '沙箱常量只含 allow-scripts');
const customModalHtml = starDisplayModalHTML({ ids: { frame: 'customFrame' }, frameTitle: '自定义展示' });
const customIframeTag = /<iframe\b[^>]*>/.exec(customModalHtml)?.[0] || '';
contains(customIframeTag, 'id="customFrame"', '自定义 id 生效');
contains(customIframeTag, 'sandbox="allow-scripts"', '自定义 id 的展示 iframe 同样带 sandbox');
excludes(customIframeTag, 'allow-same-origin', '自定义展示 iframe 同样不含 allow-same-origin');

/* 静态脚本隔离：不嵌入卡文本，不依赖同源 DOM / 存储 API */
const attackScript = extractDisplayScript(attackDoc);
ok(attackScript.length > 0, '展示文档含静态消息脚本');
contains(attackScript, "event.source !== window.parent", '脚本只接受来自 parent 的消息');
contains(attackScript, "window.parent.postMessage(message, '*')", '脚本向 parent 发送消息使用通用源');
excludes(attackScript, attack.name, '静态脚本不嵌入技能名');
excludes(attackScript, attack.desc, '静态脚本不嵌入技能描述');
excludes(attackScript, attack.id, '静态脚本不嵌入卡牌 id');
excludes(attackScript, '雷焰霜行', '静态脚本不含真实卡文本');
excludes(attackScript, '引雷成焰', '静态脚本不含真实描述文本');
excludes(attackScript, 'parent.document', '静态脚本不访问 parent.document（沙箱跨源会抛错）');
excludes(attackScript, 'window.top', '静态脚本不访问 window.top');
excludes(attackScript, 'localStorage', '静态脚本不依赖同源 localStorage');
excludes(attackScript, 'sessionStorage', '静态脚本不依赖 sessionStorage');
excludes(attackScript, 'document.cookie', '静态脚本不读取 cookie');
excludes(attackScript, 'indexedDB', '静态脚本不依赖 indexedDB');
excludes(attackScript, 'fetch(', '静态脚本不发起网络请求');
excludes(attackScript, 'eval(', '静态脚本不使用 eval');
const evilScript = extractDisplayScript(evilDoc);
excludes(evilScript, escapeHtml(evilCard.name), '恶意名称不进入静态脚本（转义后同样不进入）');
excludes(evilScript, 'alert(1)', '恶意文本不进入静态脚本');
excludes(evilScript, 'alert("desc")', '恶意描述不进入静态脚本');
ok(countOf(evilDoc, '<script') === 1, '沙箱脚本下恶意字段仍无法追加第二枚脚本', countOf(evilDoc, '<script'));
contains(evilDoc, '&lt;img src=x onerror=alert(1)&gt;', '沙箱脚本下恶意名称仍在正文中转义');
contains(evilDoc, '&lt;script&gt;alert(&quot;desc&quot;)&lt;/script&gt;', '沙箱脚本下恶意描述仍在正文中转义');
contains(evilDoc, '&lt;/script&gt;', '沙箱脚本下恶意 script 闭合仍被转义');

/* 在 Node 里执行 srcdoc 静态脚本：ready / show-star / escape close 协议仍可用 */
const attackRuntime = runStarDisplayScript(attackScript, attack.id);
ok(attackRuntime.messages.length === 1 && attackRuntime.messages[0].message.type === 'star-ready'
    && attackRuntime.messages[0].message.id === attack.id, '沙箱脚本启动后向 parent 发送 star-ready（含当前 id）',
    attackRuntime.messages);
ok(attackRuntime.messages[0].targetOrigin === '*', '沙箱脚本以 * 作为 postMessage 目标源');
const showMsg = { type: 'show-star', id: attack.id, html: { star: buildStarDisplayParts(attack).star, detail: buildStarDisplayParts(attack).detail } };
attackRuntime.dispatch('message', { source: attackRuntime.parent, data: showMsg });
ok(attackRuntime.stage.innerHTML === showMsg.html.star, '宿主发来的同 id show-star 更新卡面');
ok(attackRuntime.detail.innerHTML === showMsg.html.detail, '宿主发来的同 id show-star 更新数值链');
attackRuntime.dispatch('message', { source: { name: 'alien' }, data: showMsg });
attackRuntime.dispatch('message', { source: attackRuntime.parent, data: { type: 'show-star', id: 'other-id', html: showMsg.html } });
ok(attackRuntime.stage.innerHTML === showMsg.html.star, '无关来源/错 id 的 show-star 不更新展示');
attackRuntime.dispatch('keydown', { key: 'Escape' });
const lastRuntimeMessage = attackRuntime.messages[attackRuntime.messages.length - 1];
ok(lastRuntimeMessage.message.type === 'star-close' && lastRuntimeMessage.message.id === attack.id
    && lastRuntimeMessage.targetOrigin === '*', '沙箱脚本 Escape 向 parent 发送 star-close（含当前 id）', lastRuntimeMessage);
const evilRuntime = runStarDisplayScript(evilScript, evilCard.id);
const evilEvil = evilRuntime.messages[0];
ok(evilEvil.message.type === 'star-ready' && evilEvil.message.id === evilCard.id,
    '恶意卡的静态脚本同样只发送 ready，不携带卡文本', evilEvil);
ok(!JSON.stringify(evilRuntime.messages).includes('alert(1)'), '恶意卡脚本消息不携带恶意名称');

/* ------------------------------ 8) 宿主控制器（无 DOM 的桩） ------------------------------ */
const posted = [];
let frameLoads = 0;
const listeners = [];
const frameStub = {
    srcdoc: '',
    contentWindow: { postMessage(message) { posted.push(message); } },
    addEventListener(type, fn) { listeners.push(['frame', type, fn]); },
    removeEventListener(type, fn) { const i = listeners.findIndex((x) => x[0] === 'frame' && x[1] === type && x[2] === fn); if (i >= 0) listeners.splice(i, 1); },
};
const modalStub = {
    hidden: true,
    addEventListener(type, fn) { listeners.push(['modal', type, fn]); },
    removeEventListener(type, fn) { const i = listeners.findIndex((x) => x[0] === 'modal' && x[1] === type && x[2] === fn); if (i >= 0) listeners.splice(i, 1); },
};
const sideStub = { innerHTML: '', scrollTop: 99 };
let backFocused = 0, openerFocused = 0;
const backStub = { textContent: '', focus() { backFocused++; } };
const openerStub = { focus() { openerFocused++; } };
let openedCount = 0, closedCount = 0, lastClosed = null;
const display = createStarDisplay({
    modal: modalStub, frame: frameStub, side: sideStub, back: backStub,
    source: 'battle',
    onOpen() { openedCount++; },
    onClose(card) { closedCount++; lastClosed = card; },
});
ok(display.isOpen() === false, '控制器初始关闭');
ok(display.open(attack, { source: 'battle', opener: openerStub }) === true, '控制器可打开真实卡');
ok(modalStub.hidden === false && display.isOpen() === true, '打开后弹层显示');
ok(backStub.textContent === '← 返回交战', '打开时按来源设置返回文字');
ok(sideStub.innerHTML === detailHtml(attack) && sideStub.scrollTop === 0, '侧栏显示完整数值链并回到顶部');
ok(frameStub.srcdoc === buildStarDisplayDoc(attack), '首次打开按当前卡生成 srcdoc');
ok(backFocused === 1 && openedCount === 1, '打开后聚焦返回按钮并触发 onOpen');
ok(display.handleMessage({ source: frameStub.contentWindow, data: { type: 'star-ready', id: attack.id } }) === true, '处理 star-ready');
ok(posted.length === 1 && posted[0].type === 'show-star' && posted[0].id === attack.id && posted[0].card === attack,
    'star-ready 触发稳定 ID 的 show-star 消息');
const postedOnce = posted.length;
ok(display.open(attack, { source: 'battle' }) === true, '相同卡再次打开');
ok(posted.length === postedOnce + 1 && posted[posted.length - 1].id === attack.id, '相同 id 复用文档并推送运行时消息');
ok(display.open(action, { source: 'char' }) === true, '不同卡打开');
ok(frameStub.srcdoc === buildStarDisplayDoc(action), '不同卡重新按当前卡生成 srcdoc');
ok(backStub.textContent === '← 返回角色', '来源变化更新返回文字');
ok(display.update(common) === true && frameStub.srcdoc === buildStarDisplayDoc(common), 'update 按新卡刷新');
ok(display.handleKeydown({ key: 'Escape' }) === true, 'Escape 关闭展示');
ok(modalStub.hidden === true && display.isOpen() === false, '关闭后弹层隐藏');
ok(openerFocused === 1 && closedCount === 1 && lastClosed === common, '关闭后焦点返回触发按钮并回调');
ok(display.handleKeydown({ key: 'Escape' }) === false, '已关闭时 Escape 不重复触发');
ok(display.update(attack) === false, '关闭状态 update 不生效');
ok(display.handleMessage({ source: frameStub.contentWindow, data: { type: 'star-close', id: 'other-id' } }) === false, '不匹配 id 的 star-close 不误关');
display.open(attack, { source: 'battle', opener: openerStub });
ok(display.handleMessage({ source: frameStub.contentWindow, data: { type: 'star-close', id: attack.id } }) === true && modalStub.hidden === true,
    '匹配 id 的 star-close 关闭展示');
display.destroy();
ok(listeners.length === 0, 'destroy 清理全部监听', listeners.length);
ok(display.getCard() === null && frameStub.srcdoc === '', 'destroy 清空当前卡引用与 iframe 内容');
ok(display.open(attack, { source: 'battle' }) === true, 'destroy 后静态方法仍可用（监听已移除）');

/* ------------------------------ 8b) 宿主消息来源校验（防其他 iframe/扩展伪造） ------------------------------ */
const secPosted = [];
const secListeners = [];
const secMessageTarget = makeEventTarget();
const secKeyTarget = makeEventTarget();
let secOpened = 0, secClosed = 0;
const secFrame = {
    srcdoc: '',
    contentWindow: { postMessage(message, targetOrigin) { secPosted.push({ message, targetOrigin }); } },
    addEventListener(type, fn) { secListeners.push(['frame', type, fn]); },
    removeEventListener(type, fn) {
        const i = secListeners.findIndex((x) => x[0] === 'frame' && x[1] === type && x[2] === fn);
        if (i >= 0) secListeners.splice(i, 1);
    },
};
const secModal = {
    hidden: true,
    addEventListener(type, fn) { secListeners.push(['modal', type, fn]); },
    removeEventListener(type, fn) {
        const i = secListeners.findIndex((x) => x[0] === 'modal' && x[1] === type && x[2] === fn);
        if (i >= 0) secListeners.splice(i, 1);
    },
};
const secSide = { innerHTML: '', scrollTop: 0 };
const secBack = { textContent: '', focus() {} };
const secDisplay = createStarDisplay({
    modal: secModal, frame: secFrame, side: secSide, back: secBack,
    messageTarget: secMessageTarget, keyTarget: secKeyTarget,
    source: 'battle',
    onOpen() { secOpened++; },
    onClose() { secClosed++; },
});
ok(secDisplay.open(attack, { source: 'battle' }) === true, '安全控制器可打开真实卡');
ok(secDisplay.isOpen() && secFrame.srcdoc === buildStarDisplayDoc(attack), '安全控制器首次打开生成展示文档');
ok(secMessageTarget.count() === 1 && secKeyTarget.count() === 1, '安全控制器注册 message/keydown 监听');
const frameWin = secFrame.contentWindow;
const alienWin = { postMessage() {} };
ok(secDisplay.handleMessage({ source: alienWin, data: { type: 'star-ready', id: attack.id } }) === false,
    '无关 event.source 的 star-ready 被拒绝');
ok(secPosted.length === 0, '无关来源 star-ready 不触发 show-star 推送');
ok(secDisplay.handleMessage({ source: alienWin, data: { type: 'star-close', id: attack.id } }) === false,
    '无关 event.source 的 star-close 被拒绝');
ok(secDisplay.isOpen() && secModal.hidden === false, '无关来源 star-close 不能关闭展示');
ok(secDisplay.handleMessage({ data: { type: 'star-close', id: attack.id } }) === false,
    '缺少 event.source 的 star-close 被拒绝');
ok(secDisplay.handleMessage({ source: null, data: { type: 'star-ready', id: attack.id } }) === false,
    '空 event.source 的 star-ready 被拒绝');
ok(secDisplay.handleMessage({ source: 'window-as-string', data: { type: 'star-ready', id: attack.id } }) === false,
    '非 Window 对象的 event.source 被拒绝');
ok(secDisplay.isOpen() && secPosted.length === 0, '拒绝来源后展示仍保持打开且无消息推送');
ok(secDisplay.handleMessage({ source: frameWin, data: { type: 'star-ready', id: attack.id } }) === true,
    '当前 frame 的 star-ready 有效');
ok(secPosted.length === 1 && secPosted[0].message.type === 'show-star'
    && secPosted[0].message.id === attack.id && secPosted[0].message.card === attack,
    '当前 frame 的 star-ready 触发稳定 ID 的 show-star 消息');
ok(secPosted[0].targetOrigin === '*', '宿主向沙箱 iframe postMessage 使用 * 目标源');
ok(secDisplay.handleMessage({ source: frameWin, data: { type: 'star-ready' } }) === false, '空 id 的 star-ready 无效');
ok(secDisplay.handleMessage({ source: frameWin, data: { type: 'star-ready', id: '' } }) === false, '空字符串 id 的 star-ready 无效');
ok(secDisplay.handleMessage({ source: frameWin, data: { type: 'star-ready', id: action.id } }) === false, '错 id 的 star-ready 无效');
ok(secPosted.length === 1, '空/错 id 的 star-ready 不推送 show-star');
ok(secDisplay.handleMessage({ source: frameWin, data: { type: 'star-close' } }) === false, '空 id 的 star-close 无效');
ok(secDisplay.handleMessage({ source: frameWin, data: { type: 'star-close', id: '' } }) === false, '空字符串 id 的 star-close 无效');
ok(secDisplay.handleMessage({ source: frameWin, data: { type: 'star-close', id: action.id } }) === false, '错 id 的 star-close 无效');
ok(secDisplay.isOpen() && secModal.hidden === false, '空/错 id 的 star-close 不关闭展示');
ok(secDisplay.handleMessage({ source: frameWin, data: { type: 'unknown-type', id: attack.id } }) === false,
    '未知消息类型无效');
ok(secDisplay.isOpen(), '未知消息类型不改变展示状态');
/* 通过已注册监听派发：只有当前 frame 来源能驱动 */
secMessageTarget.dispatch('message', { source: alienWin, data: { type: 'star-close', id: attack.id } });
ok(secDisplay.isOpen(), '监听入口拒绝无关来源消息');
secMessageTarget.dispatch('message', { source: frameWin, data: { type: 'star-ready', id: attack.id } });
ok(secPosted.length === 2 && secPosted[1].message.id === attack.id, '监听入口接受当前 frame 消息');
ok(secDisplay.handleMessage({ source: frameWin, data: { type: 'star-close', id: attack.id } }) === true
    && secDisplay.isOpen() === false && secModal.hidden === true && secClosed === 1,
    '当前 frame 的匹配 id star-close 关闭展示并回调');
ok(secDisplay.handleMessage({ source: frameWin, data: { type: 'star-close', id: attack.id } }) === false,
    '已关闭后重复 star-close 不再生效');
secDisplay.open(attack, { source: 'battle' });
ok(secDisplay.isOpen() && secOpened === 2, '安全控制器可再次打开');
const secPostedBeforeDestroy = secPosted.length;
secDisplay.destroy();
ok(secListeners.length === 0 && secMessageTarget.count() === 0 && secKeyTarget.count() === 0,
    'destroy 清理 frame/modal/message/keydown 全部监听',
    { frame: secListeners.length, message: secMessageTarget.count(), key: secKeyTarget.count() });
ok(secDisplay.isOpen() === false && secDisplay.getCard() === null && secFrame.srcdoc === '',
    'destroy 清空打开状态、当前卡与 iframe 内容');
secMessageTarget.dispatch('message', { source: frameWin, data: { type: 'star-close', id: attack.id } });
secKeyTarget.dispatch('keydown', { key: 'Escape' });
ok(secFrame.srcdoc === '' && secPosted.length === secPostedBeforeDestroy,
    'destroy 后旧的 message/keydown 派发不再驱动展示');

/* ------------------------------ 9) 样式导出 ------------------------------ */
for (const needle of ['.star-card', '.vr-crest', '.brief-skill', '.brief-degraded', '.sel-top', '.chain-row', '.star-modal', '.star-card-btn', '@media(max-width:1024px)']) {
    contains(STAR_CARD_CSS, needle, 'STAR_CARD_CSS 含 ' + needle);
}
for (const needle of ['.star-display-root', '.star-display-detail', '.star-mandala', '@media(max-width:1024px)', 'prefers-reduced-motion']) {
    contains(STAR_DISPLAY_CSS, needle, 'STAR_DISPLAY_CSS 含 ' + needle);
}
excludes(STAR_CARD_CSS, 'STARCARDS', '样式不含演示 STARCARDS');
excludes(STAR_CARD_CSS, 'ARCANA', '样式不含旧 ARCANA 文案');
excludes(STAR_CARD_CSS, '#appTabs', '样式不包含原型整页外框');
excludes(STAR_CARD_CSS, '.battle-view', '样式不包含原型交战整页布局');
contains(attackDoc, '.star-display-root', '展示文档内联展示样式');

/* ------------------------------ 10) 状态容器 + 视图联动（同标题不同技能） ------------------------------ */
const pool = buildStarCards([sameNameA, sameNameB, attackSkill], { id: 'hero-1' });
const state = createStarCardState(pool);
state.setSelected(sameB.id);
state.updateAvailability([{ id: sameA.id, disabled: true, reason: 'SP 不足' }]);
const sameAButton = makeButton(sameA.id);
const sameBButton = makeButton(sameB.id);
const poolRoot = { querySelectorAll() { return [sameAButton, sameBButton]; } };
updateCardButtons(poolRoot, { selectedId: state.getSelected(), availability: state.getCards().map((c) => ({ id: c.id, ...state.getAvailability(c.id) })) });
ok(sameBButton.getAttribute('aria-pressed') === 'true' && sameAButton.getAttribute('aria-disabled') === 'true',
    '状态容器与视图按稳定 id 联动');
ok(state.getSelected() === sameB.id && findCardButton(poolRoot, sameB.id) === sameBButton, '同名卡选中态与按钮对应正确');

console.log(`共享星纹视图测试：${pass} 通过 / ${fail} 失败`);
if (fail) {
    failures.forEach((line) => console.log('  [FAIL] ' + line));
    process.exit(1);
}
console.log('✅ ui/star_card_view.js / star_display_frame.js / star_card_style.js：三份输出与展示消息均走真实数据');
