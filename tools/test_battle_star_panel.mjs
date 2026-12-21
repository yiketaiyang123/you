/**
 * test_battle_star_panel.mjs — C 席交战面板 ↔ 共享星纹适配层自测（无浏览器）
 *
 * 覆盖：
 *  - 真实卡对象（cardsOf 输出）→ 星纹模型：主动元素卡走星纹，旧卡/无效卡标记兼容
 *  - 稳定 ID：同一角色内容不变时跨刷新一致；不是数组下标
 *  - 牌面按钮状态（选中/禁用+原因）、briefHtml（非完整数值链）
 *  - 展示层标记与 createStarPanel：iframe sandbox、消息来源过滤、Esc、销毁
 *  - 静态检查：不引入演示 STARCARDS / use 数据
 */
import { readFileSync } from 'node:fs';
import C from '../src/combat-v7.js';
import {
    STAR_PANEL_CSS,
    buildBattleStarModels,
    findStarEntry,
    isStarCard,
    starDockButtonHTML,
    starBriefHTML,
    updateStarDockButtons,
    battleStarModalHTML,
    createStarPanel,
} from '../ui/battle_star_panel.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) {
    if (c) pass++;
    else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); }
}

const HERO = {
    id: 'hero', name: '林言', side: 'ally', level: 6,
    attrs: { str: 30, agi: 20, con: 20, int: 15, spi: 15 },
    hp: { max: 1200 }, mp: { max: 500 }, sp: { max: 300 },
    atk: 100, def: 80, hit: 12, eva: 4,
    skills: [
        {
            name: '雷焰霜行', kind: 'atk', quality: '稀有', elements: 'Ⅲ火 Ⅲ风 Ⅲ水',
            cost: { mp: 30 }, target: '单体敌方', power: 240,
            desc: '雷焰霜行', effectText: '对［单体敌方］造成［240］伤害。',
        },
        {
            name: '霜暴回廊', kind: 'act', quality: '稀有', elements: 'Ⅲ风 Ⅲ水 Ⅱ水',
            cost: { mp: 20 }, target: '单体敌方',
            desc: '唤起霜暴回廊', effectText: '对［单体敌方］施加［冻缓］。',
        },
        { name: '裂颅重击', kind: 'atk', power: 300, pct: 1, target: '单体敌方', desc: '旧攻击技能' },
        { name: '旧动作', kind: 'act', target: '单体敌方', desc: '旧动作技能', effectText: '造成 30 点伤害' },
        {
            name: '越级技能', kind: 'atk', quality: '普通', elements: 'Ⅳ火',
            cost: { mp: 10 }, target: '单体敌方', power: 100, desc: '超品质元素', effectText: '造成伤害',
        },
    ],
    lex: [], items: [],
};

const rawCards = C.cardsOf(HERO);
const models = buildBattleStarModels(rawCards, HERO);

ok(models.length === rawCards.length, '每个真实卡对象都有一个模型条目', models.length);
ok(models.some(m => m.star && m.star.name === '雷焰霜行'), '映射读取真实卡名');
ok(models.every(m => typeof m.starId === 'string' && m.starId.length > 0), '每个条目都有稳定 ID');

const byName = (name) => models.find(m => m.raw.name === name);
const atkStar = byName('雷焰霜行');
const actStar = byName('霜暴回廊');
const legacyAtk = byName('裂颅重击');
const legacyAct = byName('旧动作');
const invalidStar = byName('越级技能');

ok(atkStar && atkStar.isStarCard, '主动元素攻击卡走新星纹');
ok(actStar && actStar.isStarCard, '主动元素动作卡走新星纹');
ok(legacyAtk && !legacyAtk.isStarCard, '旧攻击卡不伪装星纹');
ok(legacyAct && !legacyAct.isStarCard, '旧动作卡不伪装星纹');
ok(invalidStar && !invalidStar.isStarCard, '元素超品质上限的卡不伪装星纹');
ok(legacyAtk.compatReason.includes('旧卡'), '旧卡给出兼容原因', legacyAtk.compatReason);
ok(invalidStar.compatReason.includes('元素'), '无效元素给出原因', invalidStar.compatReason);
ok(isStarCard(atkStar.star) && !isStarCard(legacyAtk.star), 'isStarCard 与条目判定一致');

// 稳定 ID：重新 cardsOf 生成的新对象仍得到同样 ID
const again = buildBattleStarModels(C.cardsOf(HERO), HERO);
const idOf = (list, name) => (list.find(m => m.raw.name === name) || {}).starId;
ok(idOf(again, '雷焰霜行') === atkStar.starId, '内容不变时跨刷新 ID 稳定');
ok(idOf(again, '裂颅重击') === legacyAtk.starId, '旧卡 ID 同样稳定');

// ID 不是数组下标：删掉第一张牌后，其余卡 ID 不变
const reordered = buildBattleStarModels(C.cardsOf({
    ...HERO,
    skills: HERO.skills.filter(s => s.name !== '雷焰霜行'),
}), HERO);
ok(reordered.length === models.length - 1, '子集映射数量正确', reordered.length);
ok(idOf(reordered, '霜暴回廊') === actStar.starId, '删牌后剩余卡 ID 不随索引漂移');
ok(idOf(reordered, '裂颅重击') === legacyAtk.starId, '删牌后旧卡 ID 不随索引漂移');

// 选中身份按 ID：findStarEntry 不用下标
ok(findStarEntry(models, actStar.starId) === actStar, '按稳定 ID 定位条目');
ok(findStarEntry(models, '不存在的ID') === null, '未知 ID 返回 null');

// 牌面按钮
const btn = starDockButtonHTML(atkStar, { selected: true, disabled: false, surface: 'battle' });
ok(btn.includes('class="star-card-btn on"'), '选中牌面按钮带 on 类', btn.slice(0, 80));
ok(btn.includes(`data-star-id="${atkStar.starId}"`), '牌面按钮带稳定 data-star-id');
ok(btn.includes('aria-pressed="true"'), '选中态 aria-pressed=true');
ok(btn.includes('data-surface="battle"'), '牌面按钮标记交战表面');
ok(btn.includes('sc-kicker') && btn.includes('雷焰霜行'), '牌面来自 B 的星纹卡面');
ok(!btn.includes('aria-disabled="true"'), '可用牌面不带 aria-disabled');

const btnOff = starDockButtonHTML(atkStar, { selected: false, disabled: true, reason: 'MP 不足' });
ok(btnOff.includes('aria-disabled="true"') && btnOff.includes('data-star-reason="MP 不足"'), '禁用牌面带原因');
ok(btnOff.includes('star-card-btn off'), '禁用牌面带 off 类');
ok(starDockButtonHTML(legacyAtk, { selected: true }) === '', '旧卡不产出星纹按钮（交给旧牌兼容显示）');
ok(starDockButtonHTML(null) === '', '空条目安全返回空串');

// 真实消耗/品质/元素如实显示，不造值
const brief = starBriefHTML(atkStar.star);
ok(brief.includes('brief-skill') && brief.includes('雷焰霜行'), 'briefHtml 输出技能名');
ok(brief.includes('品质：') && brief.includes('稀有'), 'brief 显示真实品质');
ok(brief.includes('消耗：') && brief.includes('30 MP'), 'brief 显示真实消耗', brief.slice(0, 300));
ok(brief.includes('组合词条：') && brief.includes('→'), 'brief 含组合词条名称链');
ok(brief.includes('元素：') && brief.includes('Ⅲ火'), 'brief 显示真实元素行');
ok(!brief.includes('chain-row') && !brief.includes('op-list') && !brief.includes('预算') && !brief.includes('等级和'),
    'brief 不铺完整数值链');

const legacyBrief = starBriefHTML(legacyAtk.star);
ok(legacyBrief.includes('旧卡：未声明元素'), '旧卡 brief 如实标注未声明元素');
ok(legacyBrief.includes('降级与未提供字段'), '旧卡 brief 列出降级字段');

// 展示层标记
const modalHTML = battleStarModalHTML();
ok(modalHTML.includes('id="starModal"') && modalHTML.includes('id="starFrame"'), '展示层标记含 modal/frame');
ok(modalHTML.includes('sandbox="allow-scripts"'), '展示 iframe 使用 B 的 sandbox 策略');
ok(modalHTML.includes('← 返回交战'), '展示层返回文案为返回交战');
ok(!/\ssrc=/.test(modalHTML), '展示 iframe 不引用外部文档');
ok(STAR_PANEL_CSS.includes('.star-card-btn') && STAR_PANEL_CSS.includes('.dock-pool .star-card-btn'),
    '面板 CSS 含已定星纹样式与牌坞槽宽');
// 简要右框样式：在 .dock-wrap 操作面板内、沿用原型 .star-detail 的限高/滚动，不再写进旧 combat-spell
ok(STAR_PANEL_CSS.includes('.dock-wrap .star-detail{') && STAR_PANEL_CSS.includes('overflow-y:auto')
    && STAR_PANEL_CSS.includes('max-height:178px') && STAR_PANEL_CSS.includes('align-self:stretch'),
    '右框样式沿用原型 .star-detail 的限高与自身滚动');
ok(/\.dock-wrap \.star-detail\{flex:0 0 322px/.test(STAR_PANEL_CSS)
    && /@media \(max-width:860px\)\{[\s\S]*?\.dock-wrap \.star-detail\{flex-basis:210px/.test(STAR_PANEL_CSS),
    '右框沿用原页 860px 响应式断点收窄（不重排到手牌下方）');
ok(STAR_PANEL_CSS.includes('@media (max-height:500px) and (min-width:560px)')
    && /max-height:500px[\s\S]*?\.dock-wrap \.star-detail\{flex:1 1 100%/.test(STAR_PANEL_CSS),
    '矮屏侧栏牌坞下右框跟随同列换行，不挤坏 202px 侧栏');
ok(!/\.combat-spell\[data-panel="brief"\]/.test(STAR_PANEL_CSS)
    && !STAR_PANEL_CSS.includes('.combat-spell'),
    '适配层不再给旧 combat-spell 挂 brief 样式');

// updateStarDockButtons：只按稳定 ID 更新，缺少 DOM 时安全
ok(updateStarDockButtons(null, { selectedId: atkStar.starId }) === 0, '无容器时更新安全返回 0');
{
    const fakeBtn = {
        attrs: { 'data-star-id': atkStar.starId },
        classes: new Set(),
        getAttribute(k) { return this.attrs[k] ?? null; },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        removeAttribute(k) { delete this.attrs[k]; },
        classList: { toggle(c, on) { if (on) fakeBtn.classes.add(c); else fakeBtn.classes.delete(c); } },
    };
    const root = {
        querySelectorAll() { return [fakeBtn]; },
    };
    const n = updateStarDockButtons(root, {
        selectedId: atkStar.starId,
        availability: [{ id: atkStar.starId, disabled: true, reason: 'MP 不足' }],
    });
    ok(n === 1, '状态接口按稳定 ID 更新按钮', n);
    ok(fakeBtn.attrs['aria-pressed'] === 'true', '状态接口写入选中态');
    ok(fakeBtn.attrs['aria-disabled'] === 'true' && fakeBtn.attrs['data-star-reason'] === 'MP 不足',
        '状态接口写入禁用原因');
}

/* ---------------- createStarPanel：iframe 消息 / Esc / 销毁 ---------------- */
function makeTarget() {
    const map = new Map();
    return {
        addEventListener(type, fn) {
            if (!map.has(type)) map.set(type, []);
            map.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const list = map.get(type);
            if (!list) return;
            const i = list.indexOf(fn);
            if (i >= 0) list.splice(i, 1);
        },
        fire(type, event) { (map.get(type) || []).slice().forEach(fn => fn(event)); },
        count(type) { return (map.get(type) || []).length; },
    };
}
const modalT = makeTarget();
const modal = Object.assign(modalT, { hidden: true });
const posted = [];
const frameT = makeTarget();
const frame = Object.assign(frameT, {
    srcdoc: '',
    contentWindow: { postMessage(m) { posted.push(m); } },
});
const backT = makeTarget();
const back = Object.assign(backT, { textContent: '', focused: 0, focus() { this.focused++; } });
const side = { innerHTML: '', scrollTop: 0 };
const win = makeTarget();
let opened = 0, closed = 0;
const ctl = createStarPanel({
    modal, frame, side, back,
    messageTarget: win, keyTarget: win, source: 'battle',
    onOpen: () => { opened++; }, onClose: () => { closed++; },
});

ok(ctl.isOpen() === false, '展示层默认关闭');
ok(ctl.open(atkStar.star, { opener: back }) === true, 'open 接受当前真实卡模型');
ok(modal.hidden === false, 'open 后 modal 显示');
ok(frame.srcdoc.includes('星纹展示') && frame.srcdoc.includes('雷焰霜行'), 'open 后生成展示文档');
ok(frame.srcdoc.includes('starDisplayRoot'), '展示文档来自 B 的运行时生成');
ok(side.innerHTML.includes('star-detail-doc') && side.innerHTML.includes('雷焰霜行'), '侧栏为完整星纹数值链');
ok(back.textContent.includes('返回交战'), '返回按钮文案为返回交战');
ok(opened === 1, 'onOpen 触发一次', opened);
ok(ctl.open(atkStar.star) === true && opened === 2, '重复 open 可刷新同卡');
ok(posted.some(m => m && m.type === 'show-star' && m.id === atkStar.star.id), '同卡重开推送 show-star 消息');

// 伪造来源消息必须忽略
const beforeClose = closed;
ok(ctl.handleMessage({ source: {}, data: { type: 'star-close', id: atkStar.star.id } }) === false,
    '非展示 iframe 来源的 star-close 被忽略');
win.fire('message', { source: { fake: true }, data: { type: 'star-close', id: atkStar.star.id } });
ok(ctl.isOpen() === true && closed === beforeClose, '伪造 message 不影响展示层');

// 正确来源的 star-ready 会触发重发 show-star
const postedBefore = posted.length;
win.fire('message', { source: frame.contentWindow, data: { type: 'star-ready', id: atkStar.star.id } });
ok(posted.length > postedBefore && posted[posted.length - 1].type === 'show-star',
    '展示 iframe 的 star-ready 触发重发 show-star');

// 正确来源的 star-close 关闭
win.fire('message', { source: frame.contentWindow, data: { type: 'star-close', id: atkStar.star.id } });
ok(ctl.isOpen() === false && modal.hidden === true, '展示 iframe 的 star-close 关闭展示层');
ok(closed === beforeClose + 1, 'onClose 触发一次');
ok(back.focused >= 1, '关闭后焦点回到 opener');

// Esc 关闭
ctl.open(atkStar.star, { opener: back });
ok(ctl.isOpen() === true, '重新打开后为开启态');
win.fire('keydown', { key: 'Escape' });
ok(ctl.isOpen() === false, 'Esc 关闭展示层');

// 错误 id 的 star-close 忽略
ctl.open(actStar.star, { opener: back });
win.fire('message', { source: frame.contentWindow, data: { type: 'star-close', id: 'wrong-id' } });
ok(ctl.isOpen() === true, '不匹配当前卡 ID 的 star-close 被忽略');

// destroy 清理监听与 iframe
ctl.destroy();
ok(frame.srcdoc === '', 'destroy 清空 iframe srcdoc');
ok(ctl.isOpen() === false, 'destroy 后为关闭态');
ok(win.count('message') === 0 && win.count('keydown') === 0, 'destroy 移除 window 监听',
    { message: win.count('message'), keydown: win.count('keydown') });
ok(modalT.count('click') === 0 && backT.count('click') === 0 && frameT.count('load') === 0,
    'destroy 移除 modal/back/frame 监听');

/* ---------------- 静态边界检查 ---------------- */
const panelSrc = readFileSync(new URL('../ui/battle_star_panel.js', import.meta.url), 'utf8');
const pageSrc = readFileSync(new URL('../ui/battle_v7_page.js', import.meta.url), 'utf8');
const stripComments = (src) => String(src)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '');
const panelCode = stripComments(panelSrc);
const pageCode = stripComments(pageSrc);
for (const token of ['star_interaction_data', 'star_interaction_ui', 'STARCARDS', 'use.damage', 'use.heal', 'use.shield']) {
    ok(!panelCode.includes(token), `适配层不引用演示数据：${token}`);
    ok(!pageCode.includes(token), `正式页不引用演示数据：${token}`);
}
ok(panelSrc.includes("from './star_card_model.js'") && panelSrc.includes("from './star_card_view.js'")
    && panelSrc.includes("from './star_display_frame.js'"), '适配层只消费已验收 B 模块');
ok(!panelCode.includes('battle_world') && !panelCode.includes('battle_cue_player'),
    '适配层不依赖未定战场试验模块');
ok(panelCode.includes('createStarDisplay') && panelCode.includes('buildStarCard'),
    '适配层通过 B 的构建与展示层接口工作');

// 正式页分区：brief 写操作面板 .dock-wrap 内的 #starBattleDetail，不写 #combatSpell、不触发 field.spell-open
ok(pageSrc.includes('class="dock-wrap"') && pageSrc.includes('id="starBattleDetail"'),
    '正式页在 .dock-wrap 内提供简要信息右框 #starBattleDetail');
const emptyFn = pageCode.match(/function starBriefEmptyHTML\(\)[\s\S]*?\n\}/);
ok(!!emptyFn && emptyFn[0].includes('detail-empty') && emptyFn[0].includes('已选牌面'),
    '未选牌走已定原型的简洁空态（detail-empty）');
const briefFn = pageCode.match(/function renderStarBrief\([\s\S]*?\n\}/);
ok(!!briefFn, '正式页存在独立的简要右框渲染函数 renderStarBrief');
ok(!!briefFn && briefFn[0].includes("q('#starBattleDetail')") && briefFn[0].includes('starBriefHTML'),
    'renderStarBrief 只写 #starBattleDetail 并调用 B 的 briefHtml');
ok(!!briefFn && !/combatSpell|spell-open/.test(briefFn[0]),
    'renderStarBrief 不碰 #combatSpell、不改 field.spell-open');
ok(!pageCode.includes('renderStarPanel') && !/renderStarPanel/.test(pageSrc),
    '旧「brief 写 combat-spell」的 renderStarPanel 已移除');
ok(pageCode.includes('renderStarBrief(st)') && !pageCode.includes("data-panel', 'brief'")
    && !pageCode.includes('data-panel="brief"'),
    '正式页不再把 #combatSpell 标记为 brief 面板');
ok(pageCode.includes("data-panel', 'effect'") || pageSrc.includes("data-panel', 'effect'"),
    '旧 #combatSpell 保留给引擎演出效果面板（data-panel=effect）');
ok(/\.field\.spell-open \.arena\{/.test(pageSrc) && /field\.classList\.toggle\('spell-open'/.test(pageSrc),
    'field.spell-open 只由引擎演出效果面板（showCard）驱动');

console.log(`星纹交战适配层：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ 真实卡对象可映射星纹模型、稳定 ID、旧卡兼容、brief 与展示层接口均按约定工作');
