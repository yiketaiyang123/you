/**
 * test_battle_v7_page.mjs — 新战斗页的 DOM 接线冒烟（无浏览器）
 *
 * 第一段：Shadow DOM 用最小假节点（querySelector 恒为 null，页面会退化成整份
 *   innerHTML 重写），覆盖挂载/简报/交战/出牌/角色页/刷新恢复与星纹展示层标记。
 * 第二段：用带元素登记的 Shadow DOM 替身覆盖 C 席星纹交互：
 *   真实主动元素卡 → 星纹牌面；第一次点选只选中 + 右框 briefHtml（不提交）；
 *   再点同一张牌 → 星纹展示层（不提交、阻止重复提交）；Esc 依次关展示层 / 取消选中；
 *   点合法目标 → 真实 ctx.combatV7.play 只调用一次；旧卡走兼容旧牌与旧路径。
 * 真实浏览器/酒馆布局仍需人工验收。
 */
import C from '../src/combat-v7.js';
import { renderCombat, bindCombat, teardownCombat, refreshCombat } from '../ui/battle_v7_page.js';
import { buildBattleStarModels } from '../ui/battle_star_panel.js';

let pass = 0, fail = 0;
const bad = [];
function ok(c, m, x) { if (c) pass++; else { fail++; bad.push(m + (x !== undefined ? ' → ' + JSON.stringify(x) : '')); } }

/** 极简 HTML 祖先栈：解析渲染结果，用来断言某个节点被哪些祖先分区包着（不依赖浏览器布局）。 */
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
function ancestorsOf(html, predicate) {
    const stack = [];
    const src = String(html || '').replace(/<style[\s\S]*?<\/style>/gi, '');
    const re = /<!--[\s\S]*?-->|<\/?([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
    let m;
    while ((m = re.exec(src))) {
        if (m[0].startsWith('<!--')) continue;
        const tag = String(m[1]).toLowerCase();
        const attrs = m[2] || '';
        if (m[0].startsWith('</')) {
            for (let i = stack.length - 1; i >= 0; i--) {
                if (stack[i].tag === tag) { stack.length = i; break; }
            }
            continue;
        }
        if (predicate(tag, attrs)) return stack.slice();
        if (attrs.trim().endsWith('/') || VOID_TAGS.has(tag)) continue;
        stack.push({ tag, attrs });
    }
    return null;
}

const listeners = [];
const shadow = {
    innerHTML: '',
    addEventListener(type, fn) { listeners.push({ type, fn }); },
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
};
const host = { attachShadow() { return shadow; }, innerHTML: '' };
const state = C.createBattle({
    seed: 'page',
    allies: [{
        id: 'hero', name: '林言', side: 'ally', level: 6,
        attrs: { str: 30, agi: 20, con: 20, int: 15, spi: 15 },
        hp: { max: 1200 }, mp: { max: 500 }, sp: { max: 300 },
        atk: 100, def: 80, hit: 12, eva: 4,
        skills: [{ name: '裂颅重击', kind: 'atk', power: 300, pct: 1, target: '单体敌方', desc: '造成伤害' }],
        lex: [], items: [],
    }],
    enemies: [{
        id: 'e1', name: '霜骨守卫', side: 'enemy', level: 5,
        attrs: { str: 20, agi: 10, con: 15, int: 8, spi: 8 },
        hp: { max: 1500 }, atk: 80, def: 100, hit: 5, eva: 2,
    }],
});
let current = null;
let played = null;
let supported = null;
let reordered = null;
const ctx = {
    esc: (x) => String(x == null ? '' : x),
    toast: () => {},
    closePanel: () => {},
    combatV7: {
        state: () => current,
        hero: () => state.allies[0],
        party: () => [],
        signal: () => ({ enemies: [{ name: '霜骨守卫', level: 5 }] }),
        startFromSignal: () => { current = state; return { ok: true, state }; },
        cards: () => C.cardsOf(state.allies[0]),
        play: (card, targets) => { played = { card, targets }; return { ok: true }; },
        skip: () => ({ ok: true }),
        auto: () => ({ ok: true }),
        stepAI: () => ({ ok: true }),
        focus: () => ({ ok: true }),
        support: (a, t) => { supported = { a, t }; return { ok: true }; },
        reorder: (id, dir) => { reordered = { id, dir }; return { ok: true }; },
        stat: () => state.stat,
        intent: () => [],
        domain: () => [],
        finish: () => ({ ok: true, report: '战报', outcome: '敌方全灭' }),
    },
};
bindCombat(ctx, host);
renderCombat(ctx, host);
ok(shadow.innerHTML.includes('交战 · v7'), '页面挂到 Shadow DOM');
ok(shadow.innerHTML.includes('进入交战'), '初始显示简报与进入交战');
ok(shadow.innerHTML.includes('霜骨守卫'), '简报显示待战敌人');
ok(shadow.innerHTML.includes('林言'), '简报显示角色名');
ok(shadow.innerHTML.includes('双方战力') && shadow.innerHTML.includes('我方技能一览'), '简报含战力与技能一览');
ok(shadow.innerHTML.includes('fieldLog') && shadow.innerHTML.includes('class="mid"'), '战报浮层挂在 .mid 内');
ok(shadow.innerHTML.includes('cardwrap') && shadow.innerHTML.includes('flipcard') && shadow.innerHTML.includes('arrowLayer'), '六段式演出骨架齐全');
ok(shadow.innerHTML.includes('domainLayer') && shadow.innerHTML.includes('domainBar') && shadow.innerHTML.includes('domainCard'), '领域层骨架齐全');
ok(shadow.innerHTML.includes('attrPanel') && shadow.innerHTML.includes('buffBox') && shadow.innerHTML.includes('statBox'), '角色页骨架齐全');
ok(shadow.innerHTML.includes('id="starModal"') && shadow.innerHTML.includes('id="starFrame"'), '星纹展示层标记挂进 Shadow DOM');
ok(shadow.innerHTML.includes('sandbox="allow-scripts"'), '星纹展示 iframe 带 B 的 sandbox 策略');
ok(shadow.innerHTML.includes('← 返回交战'), '星纹展示返回按钮文案为返回交战');
ok(shadow.innerHTML.includes('.star-card-btn') && shadow.innerHTML.includes('.dock-pool .star-card-btn'), '星纹面板 CSS 注入 Shadow DOM');

function click(attrs) {
    const t = {
        hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
        getAttribute(k) { return attrs[k]; },
        closest() { return this; },
    };
    listeners.filter(l => l.type === 'click').forEach(l => l.fn({ target: t }));
}
click({ 'data-v7': 'start' });
ok(shadow.innerHTML.includes('攻击技能'), '进入交战后显示攻击/动作牌区');
ok(shadow.innerHTML.includes('林言'), '交战中显示我方头像');
ok(shadow.innerHTML.includes('霜骨守卫'), '交战中显示敌方头像');
ok(shadow.innerHTML.includes('跳过本回合') && shadow.innerHTML.includes('自动战斗'), '交战中显示控制条');
ok(shadow.innerHTML.includes('跳过结算') && shadow.innerHTML.includes('暂停'), '控制条含暂停与跳过结算');
ok(shadow.innerHTML.includes('回合 1'), '战报里有回合头');

// 分区归属：简要信息右框必须在底部 .dock-wrap 操作面板内，不在战场 #field/#combatSpell 内
const markedHtml = shadow.innerHTML;
const detailAnc = ancestorsOf(markedHtml, (t, a) => /id="starBattleDetail"/.test(a));
ok(!!detailAnc, '交战页包含操作面板右框 #starBattleDetail');
ok(!!detailAnc && detailAnc.some(a => /class="[^"]*dock-wrap/.test(a.attrs)),
    '简要信息右框位于底部操作面板 .dock-wrap 内', detailAnc && detailAnc.map(a => a.tag + ':' + a.attrs.slice(0, 48)));
ok(!!detailAnc && !detailAnc.some(a => /id="field"|class="field/.test(a.attrs)),
    '简要信息右框不在战场 #field/.field 内');
ok(!!detailAnc && !detailAnc.some(a => /id="combatSpell"|combat-spell/.test(a.attrs)),
    '简要信息右框不在旧 #combatSpell 内');
const spellAnc = ancestorsOf(markedHtml, (t, a) => /id="combatSpell"/.test(a));
ok(!!spellAnc && spellAnc.some(a => /id="field"/.test(a.attrs)),
    '旧 #combatSpell 仍留在战场 #field 内（只给引擎演出效果面板）');
ok(!!spellAnc && !spellAnc.some(a => /dock-wrap/.test(a.attrs)),
    '旧 #combatSpell 不在操作面板 .dock-wrap 内');
ok(markedHtml.indexOf('id="dockPool"') < markedHtml.indexOf('id="starBattleDetail"')
    && markedHtml.indexOf('id="starBattleDetail"') < markedHtml.indexOf('id="dockL"'),
    '简要右框在牌坞右侧、导航按钮之前（与已定落地版同一分区）',
    { pool: markedHtml.indexOf('id="dockPool"'), detail: markedHtml.indexOf('id="starBattleDetail"'), nav: markedHtml.indexOf('id="dockL"') });
ok(markedHtml.includes('class="dock-brief star-detail"'), '简要右框沿用已定原型 .star-detail 的尺寸口径');
ok(markedHtml.includes('id="starBattleDetail"') && markedHtml.includes('detail-empty'),
    '未选牌时右框给出简洁空态而不是空白');

// 让主角成为当前行动者，点第一张攻击牌，再点敌方目标。
state.activeId = 'hero';
state.order = [state.allies[0], state.enemies[0]];
state.turnIndex = 0;
click({ 'data-v7': 'btl' });
const atkIndex = C.cardsOf(state.allies[0]).findIndex(c => c.kind === 'atk');
click({ 'data-card': '', 'data-i': String(atkIndex) });
const enemyId = state.enemies[0].id;
click({ 'data-chip': '', 'data-id': enemyId });
ok(played && played.card && played.targets.includes(enemyId), '点牌 → 点敌方目标会交给引擎出牌', played);

// 简报页站位调整
click({ 'data-v7': 'prep' });
click({ 'data-mv': '-1', 'data-u': 'hero' });
ok(reordered && reordered.id === 'hero' && reordered.dir === -1, '简报 ▲▼ 交给接线层调站位', reordered);

// 角色页
click({ 'data-v7': 'char' });
ok(shadow.innerHTML.includes('attrPanel') && shadow.innerHTML.includes('物品栏'), '角色页可切换并渲染');
click({ 'data-bag': 'skill' });
ok(shadow.innerHTML.includes('裂颅重击'), '物品栏切到技能页后列出技能');

// 刷新恢复：已有事件应补进战报
refreshCombat(ctx, host);
ok(shadow.innerHTML.includes('回合 1'), '刷新后战报仍能重建');
teardownCombat();

/* ==================== 第二段：真实星纹手牌/右框/展示层接线 ==================== */
function makeEl(tag = 'div') {
    const map = new Map();
    const attrs = {};
    const classes = new Set();
    const el = {
        tag, attrs, hidden: false, innerHTML: '', textContent: '', disabled: false,
        dataset: {}, scrollWidth: 0, clientWidth: 0, scrollLeft: 0, scrollTop: 0,
        offsetHeight: 0, scrollHeight: 0, focused: 0,
        style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
        classList: {
            add(...cs) { cs.forEach(c => classes.add(c)); },
            remove(...cs) { cs.forEach(c => classes.delete(c)); },
            toggle(c, on) {
                if (on === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
                else if (on) classes.add(c); else classes.delete(c);
            },
            contains(c) { return classes.has(c); },
        },
        setAttribute(k, v) { attrs[k] = String(v); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
        hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
        removeAttribute(k) { delete attrs[k]; },
        addEventListener(type, fn) { if (!map.has(type)) map.set(type, []); map.get(type).push(fn); },
        removeEventListener(type, fn) {
            const l = map.get(type); if (!l) return;
            const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1);
        },
        fire(type, ev) { (map.get(type) || []).slice().forEach(fn => fn(ev)); },
        listenerCount(type) { return (map.get(type) || []).length; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        appendChild() {},
        closest() { return null; },
        focus() { el.focused++; },
    };
    return el;
}
function makeShadowStub() {
    const reg = new Map();
    const map = new Map();
    return {
        innerHTML: '',
        register(sel, el) { reg.set(sel, el); return el; },
        addEventListener(type, fn) { if (!map.has(type)) map.set(type, []); map.get(type).push(fn); },
        removeEventListener(type, fn) {
            const l = map.get(type); if (!l) return;
            const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1);
        },
        fire(type, ev) { (map.get(type) || []).slice().forEach(fn => fn(ev)); },
        listenerCount(type) { return (map.get(type) || []).length; },
        querySelector(sel) { return reg.get(sel) || null; },
        querySelectorAll() { return []; },
    };
}
/** 模拟点击目标：属性选择器命中自身，#dockPool 返回牌坞容器。 */
function makeTargetNode(attrs, poolEl) {
    const node = {
        attrs,
        hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
        closest(sel) {
            if (sel === '#dockPool') return poolEl;
            if (/\[data-star-id\]|\[data-card\]|\[data-chip\]|\[data-v7\]|\[data-tab\]/.test(sel)) return node;
            return null;
        },
    };
    return node;
}

// 无浏览器：canvas 取不到 2D 上下文，实验战场挂载直接返回 null（经典布局占位）
globalThis.document = { createElement: () => ({ getContext: () => null }) };
globalThis.window = {
    map: new Map(),
    addEventListener(type, fn) {
        if (!this.map.has(type)) this.map.set(type, []);
        this.map.get(type).push(fn);
    },
    removeEventListener(type, fn) {
        const l = this.map.get(type); if (!l) return;
        const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1);
    },
    fire(type, ev) { (this.map.get(type) || []).slice().forEach(fn => fn(ev)); },
    count(type) { return (this.map.get(type) || []).length; },
};
const listeners2 = [];
const sh2 = makeShadowStub();
const poolEl = sh2.register('#dockPool', makeEl('div'));
const combatSpell = sh2.register('#combatSpell', makeEl('aside'));
combatSpell.hidden = true;
const starDetail = sh2.register('#starBattleDetail', makeEl('aside'));
const fieldEl = sh2.register('#field', makeEl('div'));
const dockEl = sh2.register('#dock', makeEl('div'));
sh2.register('#dockTip', makeEl('span'));
sh2.register('#v7-root', makeEl('div'));
sh2.register('#foeChips', makeEl('div'));
sh2.register('#allyChips', makeEl('div'));
sh2.register('#axisList', makeEl('div'));
sh2.register('#statusBar', makeEl('div'));
const starModal = sh2.register('#starModal', makeEl('div'));
starModal.hidden = true;
const starFrame = sh2.register('#starFrame', makeEl('iframe'));
starFrame.contentWindow = { postMessage() {} };
const starSide = sh2.register('#starSideBody', makeEl('div'));
const starBack = sh2.register('#starBack', makeEl('button'));
const host2 = {
    shadowRoot: sh2,
    attachShadow() { return sh2; },
    innerHTML: '',
};
const state2 = C.createBattle({
    seed: 'page-star',
    allies: [{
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
            { name: '裂颅重击', kind: 'atk', power: 300, pct: 1, target: '单体敌方', desc: '旧攻击技能' },
            {
                name: '霜暴回廊', kind: 'act', quality: '稀有', elements: 'Ⅲ风 Ⅲ水 Ⅱ水',
                cost: { mp: 20 }, target: '单体敌方', desc: '唤起霜暴回廊', effectText: '对［单体敌方］施加［冻缓］。',
            },
            { name: '旧动作', kind: 'act', target: '单体敌方', desc: '旧动作技能', effectText: '造成 30 点伤害' },
        ],
        lex: [], items: [],
    }],
    enemies: [{
        id: 'e1', name: '霜骨守卫', side: 'enemy', level: 5,
        attrs: { str: 20, agi: 10, con: 15, int: 8, spi: 8 },
        hp: { max: 1500 }, atk: 80, def: 100, hit: 5, eva: 2,
    }],
});
let current2 = null;
const playCalls2 = [];
const ctx2 = {
    esc: (x) => String(x == null ? '' : x),
    toast: (msg) => { listeners2.push(String(msg)); },
    closePanel: () => {},
    combatV7: {
        state: () => current2,
        hero: () => state2.allies[0],
        party: () => [],
        signal: () => ({ enemies: [{ name: '霜骨守卫', level: 5 }] }),
        startFromSignal: () => { current2 = state2; return { ok: true, state: state2 }; },
        cards: () => C.cardsOf(state2.allies[0]),
        play: (card, targets) => { playCalls2.push({ card, targets }); return { ok: true }; },
        skip: () => ({ ok: true }),
        auto: () => ({ ok: true }),
        stepAI: () => ({ ok: true }),
        focus: () => ({ ok: true }),
        support: () => ({ ok: true }),
        reorder: () => ({ ok: true }),
        stat: () => state2.stat,
        intent: () => [],
        domain: () => [],
        finish: () => ({ ok: true, report: '战报', outcome: '敌方全灭' }),
    },
};
bindCombat(ctx2, host2);
renderCombat(ctx2, host2);
sh2.fire('click', { target: makeTargetNode({ 'data-v7': 'start' }, poolEl) });
ok(current2 === state2, '第二段：进入交战建立真实战斗状态');
state2.activeId = 'hero';
state2.order = [state2.allies[0], state2.enemies[0]];
state2.turnIndex = 0;
sh2.fire('click', { target: makeTargetNode({ 'data-v7': 'btl' }, poolEl) });

// 真实卡对象 → 稳定星纹 ID（与应用内映射同源）
const models2 = buildBattleStarModels(C.cardsOf(state2.allies[0]), state2.allies[0]);
const entryOf = (name) => models2.find(m => m.raw.name === name);
const atkEntry = entryOf('雷焰霜行');
const legacyAtkEntry = entryOf('裂颅重击');
const actEntry = entryOf('霜暴回廊');
const legacyActEntry = entryOf('旧动作');
ok(atkEntry && atkEntry.isStarCard && !legacyAtkEntry.isStarCard, '第二段：元素卡/旧卡的星纹判定正确');

ok(poolEl.innerHTML.includes('star-card-btn'), '牌坞真实元素攻击卡渲染为星纹牌面');
ok(poolEl.innerHTML.includes(`data-star-id="${atkEntry.starId}"`), '星纹牌面带稳定 data-star-id');
ok(poolEl.innerHTML.includes('裂颅重击') && poolEl.innerHTML.includes('data-card'), '旧卡在牌坞保留旧牌兼容显示');
ok((poolEl.innerHTML.match(/star-card-btn/g) || []).length === 1,
    '只有真实元素主动卡走星纹（旧卡不伪装星纹）', (poolEl.innerHTML.match(/star-card-btn/g) || []).length);

// 第一次点星纹牌：只选中 + 操作面板右框 brief，不提交
const starTarget = makeTargetNode({ 'data-star-id': atkEntry.starId }, poolEl);
sh2.fire('click', { target: starTarget });
ok(playCalls2.length === 0, '第一次点选只选中，不提交引擎', playCalls2.length);
ok(starDetail.getAttribute('data-brief') === 'star', '选中后操作面板右框 #starBattleDetail 进入选中态');
ok(starDetail.innerHTML.includes('brief-skill') && starDetail.innerHTML.includes('雷焰霜行'),
    '右框显示 B 的 briefHtml');
ok(starDetail.innerHTML.includes('品质：') && starDetail.innerHTML.includes('消耗：')
    && starDetail.innerHTML.includes('组合词条：'), '右框含品质/消耗/组合词条');
ok(!starDetail.innerHTML.includes('op-list') && !starDetail.innerHTML.includes('chain-row'),
    '右框不铺完整数值链');
ok(combatSpell.hidden === true && combatSpell.innerHTML === '',
    '选中简明信息不写进战场 #combatSpell', { hidden: combatSpell.hidden, html: combatSpell.innerHTML.slice(0, 40) });
ok(combatSpell.getAttribute('data-panel') === null,
    '#combatSpell 不再被标记为 brief 面板（不与右框混用）', combatSpell.getAttribute('data-panel'));
ok(fieldEl.classList.contains('spell-open') === false,
    '选中简明信息不触发 field.spell-open（战场不为 brief 让位）');
ok(poolEl.innerHTML.includes('aria-pressed="true"'), '选中牌面按钮 aria-pressed=true');

// 已选状态下再点同一张牌：打开完整星纹展示层，不提交
sh2.fire('click', { target: starTarget });
ok(starModal.hidden === false, '二次点同一张牌打开星纹展示层');
ok(starFrame.srcdoc.includes('雷焰霜行') && starFrame.srcdoc.includes('starDisplayRoot'),
    '展示 iframe 文档由 B 的运行时按当前卡生成');
ok(starSide.innerHTML.includes('star-detail-doc'), '展示侧栏显示完整数值链');
ok(playCalls2.length === 0, '打开展示层不提交引擎', playCalls2.length);

// 展示层打开：目标点击不能绕过锁定提交
sh2.fire('click', { target: makeTargetNode({ 'data-chip': '', 'data-id': 'e1' }, poolEl) });
ok(playCalls2.length === 0, '展示层打开时点目标不提交', playCalls2.length);

// 展示 iframe → 宿主窗口的 star-close 消息（modal 在 Shadow DOM 内仍走 window message）
globalThis.window.fire('message', { source: starFrame.contentWindow, data: { type: 'star-close', id: atkEntry.star.id } });
ok(starModal.hidden === true, '来自展示 iframe 的 star-close 关闭展示层');
ok(starDetail.getAttribute('data-brief') === 'star' && starDetail.innerHTML.includes('雷焰霜行'),
    '关闭展示层后回到交战且操作面板右框的选中简报保留');
ok(combatSpell.hidden === true && fieldEl.classList.contains('spell-open') === false,
    '关闭展示层后 #combatSpell 与 spell-open 仍未被 brief 占用');
ok(playCalls2.length === 0, '关闭展示层不触发提交', playCalls2.length);

// 二次点牌再开 → Esc 只关展示层，保留选中；再按 Esc 才取消选中
sh2.fire('click', { target: starTarget });
ok(starModal.hidden === false, '再次二次点牌可重新打开展示层');
globalThis.window.fire('keydown', { key: 'Escape' });
ok(starModal.hidden === true && starDetail.getAttribute('data-brief') === 'star',
    'Esc 关闭展示层并回到交战（选中保留）');
globalThis.window.fire('keydown', { key: 'Escape' });
ok(starDetail.getAttribute('data-brief') === 'empty' && starDetail.innerHTML.includes('detail-empty')
    && !starDetail.innerHTML.includes('brief-skill'),
    '展示层关闭后 Esc 取消选中，右框回到简洁空态');
ok(combatSpell.hidden === true && fieldEl.classList.contains('spell-open') === false,
    '取消选中后 #combatSpell 与 spell-open 仍未被占用');

// 旧卡兼容：仍可选中、右框如实降级标注未声明元素；二次点取消选中，不开星纹展示层
sh2.fire('click', { target: makeTargetNode({ 'data-star-id': legacyAtkEntry.starId }, poolEl) });
ok(playCalls2.length === 0, '旧卡点选不提交', playCalls2.length);
ok(starDetail.getAttribute('data-brief') === 'star' && starDetail.innerHTML.includes('裂颅重击'),
    '旧卡简明信息同样显示在操作面板右框');
ok(starDetail.innerHTML.includes('旧卡：未声明元素') && starDetail.innerHTML.includes('brief-degraded'),
    '旧卡右框如实标注降级字段，不冒充有效星纹');
ok(!starDetail.innerHTML.includes('chain-row') && !starDetail.innerHTML.includes('op-list'),
    '旧卡右框同样不铺完整数值链');
ok(combatSpell.hidden === true && fieldEl.classList.contains('spell-open') === false,
    '旧卡点选同样不碰 #combatSpell 与 spell-open');
ok(starModal.hidden === true, '旧卡点选不开星纹展示层');
sh2.fire('click', { target: makeTargetNode({ 'data-star-id': legacyAtkEntry.starId }, poolEl) });
ok(starDetail.getAttribute('data-brief') === 'empty' && starDetail.innerHTML.includes('detail-empty'),
    '旧卡二次点取消选中，右框回到空态');
ok(starModal.hidden === true && combatSpell.hidden === true, '旧卡二次点不开星纹展示层也不碰 #combatSpell');

// 切页签清空选中；动作页显示动作元素卡与旧动作兼容卡
sh2.fire('click', { target: makeTargetNode({ 'data-tab': 'act', 'data-slot': 'act' }, poolEl) });
ok(poolEl.innerHTML.includes('霜暴回廊') && poolEl.innerHTML.includes('旧动作'), '动作页列出真实动作牌');
ok((poolEl.innerHTML.match(/star-card-btn/g) || []).length === 1,
    '动作页只有元素动作卡走星纹', (poolEl.innerHTML.match(/star-card-btn/g) || []).length);
ok(poolEl.innerHTML.includes(`data-star-id="${actEntry.starId}"`), '动作星纹牌带稳定 ID');
sh2.fire('click', { target: makeTargetNode({ 'data-star-id': actEntry.starId }, poolEl) });
ok(starDetail.getAttribute('data-brief') === 'star' && starDetail.innerHTML.includes('霜暴回廊'),
    '动作元素卡选中在操作面板右框显示 brief');
ok(combatSpell.hidden === true && fieldEl.classList.contains('spell-open') === false,
    '动作元素卡选中同样不碰 #combatSpell 与 spell-open');
sh2.fire('click', { target: makeTargetNode({ 'data-tab': 'atk', 'data-slot': 'atk' }, poolEl) });
ok(starDetail.getAttribute('data-brief') === 'empty' && !starDetail.innerHTML.includes('brief-skill'),
    '切换页签清空选中，右框回到空态');

// 选中真实元素攻击卡 → 点合法目标：只调用一次引擎，忙时/连点不重复提交
sh2.fire('click', { target: starTarget });
ok(playCalls2.length === 0, '重新选中星纹卡不提交', playCalls2.length);
sh2.fire('click', { target: makeTargetNode({ 'data-chip': '', 'data-id': 'e1' }, poolEl) });
ok(playCalls2.length === 1, '点合法目标提交真实引擎一次', playCalls2.length);
ok(playCalls2[0] && playCalls2[0].card.name === '雷焰霜行'
    && Array.isArray(playCalls2[0].targets) && playCalls2[0].targets[0] === 'e1',
    '提交的是当前真实卡与合法目标 ID', playCalls2[0]);
sh2.fire('click', { target: makeTargetNode({ 'data-chip': '', 'data-id': 'e1' }, poolEl) });
sh2.fire('click', { target: starTarget });
ok(playCalls2.length === 1, '动画/忙时连点不重复提交', playCalls2.length);

// 拆页清理：窗口与 Shadow 监听全部移除
teardownCombat();
ok(sh2.listenerCount('click') === 0, '拆页移除 Shadow 点击监听');
ok(globalThis.window.count('keydown') === 0 && globalThis.window.count('message') === 0,
    '拆页移除 window 键盘/消息监听',
    { keydown: globalThis.window.count('keydown'), message: globalThis.window.count('message') });
delete globalThis.window;
delete globalThis.document;

console.log(`战斗页接线：${pass} 通过 / ${fail} 失败`);
if (fail) { bad.forEach(b => console.log('  ✗', b)); process.exit(1); }
console.log('✅ v7 战斗页能挂载、读角色/敌人、进入交战、切换角色页，并接入星纹手牌/右框/展示层');
