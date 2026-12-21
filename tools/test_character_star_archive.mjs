/**
 * tools/test_character_star_archive.mjs
 * 角色档案星纹接入（ui/character_star_archive.js + ui/character_v2.js）回归：
 *   - 真实技能数组 → buildStarCards → 混合列表（星纹主动牌 + 旧技能牌共存），不丢技能
 *   - 动态筛选计数（不写死 6/2/4/0/0），owner 用稳定角色 ID，不按名字/下标猜
 *   - 技能梗概浮层用 briefHtml；左/中列右展、最右列左展，空间不足夹在可视区
 *   - 再点已选牌面开完整星纹（B 的 createStarDisplay + sandbox iframe），返回恢复选中/梗概
 *   - 点外部 / Esc / 滚动 / 缩放收起；筛选变化清选择；保留原页签/筛选
 *   - 不出现演示 STARCARDS / 固定六张 / 下标身份
 */
import {
    ARCHIVE_FILTERS,
    ARCHIVE_GRID_CLASS,
    STAR_ARCHIVE_GRID_CLASS,
    STAR_ARCHIVE_POPOVER_ID,
    STAR_ARCHIVE_STYLE_ID,
    STAR_ARCHIVE_CSS,
    archiveLegacyKind,
    archiveOwnerId,
    isStarArchiveCard,
    buildArchiveSkillView,
    filterArchiveItems,
    archiveChipsHtml,
    archiveGridHtml,
    archivePopoverHtml,
    archivePopoverGeometry,
    archiveStyleText,
    ensureArchiveStyle,
    archiveLayerHtml,
    createStarArchiveController,
} from '../ui/character_star_archive.js';
import { briefHtml, detailHtml } from '../ui/star_card_view.js';
import { buildStarDisplayDoc } from '../ui/star_display_frame.js';

let pass = 0, fail = 0;
const failures = [];
function ok(condition, message, detail) {
    if (condition) { pass++; }
    else { fail++; failures.push(message + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))); }
}
function contains(text, needle, message) { ok(String(text).includes(needle), message, { needle }); }
function excludes(text, needle, message) { ok(!String(text).includes(needle), message, { needle }); }

/* ------------------------------ 真实快照技能夹具 ------------------------------ */

/** 接近 core/item_link.js buildSnapshot 输出的技能条目：top-level 展示字段 + 原始 fields。 */
function snapshotSkill(spec = {}) {
    const {
        name, quality = '稀有', type = '主动', kind, power, cost, target,
        tags = [], desc = '', effect = '', elements, craftOnly = false, passive = false,
        extra = {},
    } = spec;
    const raw = {
        品质: quality,
        类型: type,
        标签: tags,
        效果: effect,
        描述: desc,
        ...(elements !== undefined ? { 元素: elements } : {}),
        ...extra,
    };
    return {
        name, slot: 'skill', position: '', quality, unique: false, count: 1,
        type, tags, desc, effectText: effect,
        ...(kind !== undefined ? { kind } : {}),
        ...(power !== undefined ? { power } : {}),
        ...(cost !== undefined ? { cost } : {}),
        ...(target !== undefined ? { target } : {}),
        ...(craftOnly ? { craftOnly: true } : {}),
        ...(passive ? { passive: true } : {}),
        base: power != null ? { power, ...(cost ? { cost } : {}) } : null,
        bonus: null, mods: [], effects: [], lex: [],
        proto: { core: [], lines: [] }, parsed: true, raw: '',
        fields: raw,
    };
}

const realAttack = snapshotSkill({
    name: '霜刃回旋', quality: '稀有', type: '主动', kind: 'atk',
    power: 140, cost: { mp: 0, sp: 22 }, target: '3名敌方',
    tags: ['敏捷', '3名敌方', '核心功能：伤害', '威力：140'],
    desc: '借霜风回旋斩向三名敌人。',
    effect: '对［3名敌方］造成［100%冰冷伤害］',
    elements: 'Ⅲ风 Ⅲ水 Ⅲ水',
});
const realAction = snapshotSkill({
    name: '回风护幕', quality: '稀有', type: '主动', kind: 'act',
    cost: { mp: 16, sp: 0 }, target: '全体友方',
    tags: ['敏捷', '全体友方', '核心功能：增益'],
    desc: '扬起回风护住队友。',
    effect: '基础词条：［Ⅱ招架］\n元素：Ⅲ风 Ⅲ风 Ⅱ水',
    elements: 'Ⅲ风 Ⅲ风 Ⅱ水',
});
const oldAttack = snapshotSkill({
    name: '旧式直刺', quality: '普通', type: '主动', kind: 'atk',
    power: 55, cost: { mp: 8, sp: 0 }, target: '单体敌方',
    tags: ['力量', '单体敌方', '攻击'],
    desc: '旧卡的直刺。', effect: '对单体敌方造成伤害。',
});
const passiveSkill = snapshotSkill({
    name: '霜息', quality: '稀有', type: '被动', passive: true,
    tags: ['被动', '智力'], desc: '呼吸间凝霜。',
    effect: '［常驻］受到攻击时获得护盾。',
    elements: 'Ⅲ水 Ⅲ水 Ⅲ水',
});
const productionSkill = snapshotSkill({
    name: '炼金术', quality: '普通', type: '生产', craftOnly: true,
    tags: ['生产', '炼金', '部位：消耗品'], desc: '把材料炼成药膏。', effect: '',
});
const incompleteSkill = snapshotSkill({
    name: '残缺技能', quality: '稀有', type: '主动',
    tags: [], desc: '字段残缺的旧技能。', effect: '',
});

const snapshot = {
    heroName: '主角',
    hero: { name: '林言' }, // 玩家显示名：不能拿来当 owner 身份
    skills: [realAttack, realAction, oldAttack, passiveSkill, productionSkill, incompleteSkill],
};

/* ------------------------------ 1) 稳定 owner / 真实技能分类 ------------------------------ */
ok(archiveOwnerId(snapshot, '') === 'hero:主角', 'owner 用角色层键，不用玩家显示名');
ok(archiveOwnerId({ heroName: '主角', hero: { name: '换了个名字' } }, '') === 'hero:主角', '玩家显示名变化不影响 owner');
ok(archiveOwnerId({}, '塞西') === 'companion:塞西', '队友 owner 用关系列表键');
ok(archiveOwnerId(null, '') === 'hero:hero', '缺 owner 键时稳定兜底');
ok(archiveLegacyKind(oldAttack) === '攻击', '旧技能旧分类规则保留');
ok(archiveLegacyKind(passiveSkill) === '被动' && archiveLegacyKind(productionSkill) === '生产', '旧技能被动/生产分类保留');

const view = buildArchiveSkillView(snapshot.skills, { id: archiveOwnerId(snapshot, '') });
ok(view.ownerId === 'hero:主角', '视图记录稳定 ownerId', view.ownerId);
ok(view.items.length === 6, '真实技能全部进入列表，不丢技能', view.items.length);
const starItems = view.items.filter((it) => it.kind === 'star');
const legacyItems = view.items.filter((it) => it.kind === 'legacy');
ok(starItems.length === 2 && legacyItems.length === 4, '只有真实主动攻击/动作+有效元素走星纹，其余保留旧牌', { star: starItems.length, legacy: legacyItems.length });
ok(starItems.every((it) => it.card && it.card.id.startsWith('hero:主角:')), '星纹牌稳定 id 由 owner + 技能键组成', starItems.map((it) => it.card.id));
ok(starItems.some((it) => it.card.slot === 'attack' && it.card.power === 140 && it.card.cost.sp === 22), '真实攻击牌威力/消耗来自快照');
const actionCard = starItems.find((it) => it.card.slot === 'action');
ok(!!actionCard && actionCard.card.basicAffix && actionCard.card.basicAffix.name === '招架' && actionCard.card.basicAffix.lv === 2,
    '真实动作牌基础词条来自协议效果行', actionCard && actionCard.card.basicAffix);
ok(actionCard && actionCard.card.resolved && actionCard.card.resolved.valid, '真实动作牌元素组合有效');
ok(legacyItems.some((it) => it.raw === passiveSkill), '被动技能带元素也不硬映射星纹');
ok(legacyItems.some((it) => it.raw === productionSkill), '生产技能保留旧牌');
ok(legacyItems.some((it) => it.raw === oldAttack), '无元素旧技能保留旧牌');
ok(legacyItems.some((it) => it.raw === incompleteSkill), '未知/残缺字段降级保留不崩');
ok(isStarArchiveCard({ slot: 'attack', id: 'x', elementValid: false }) === false, '无有效元素不算星纹牌');
ok(isStarArchiveCard({ slot: 'passive', id: 'x', elementValid: true, resolved: { valid: true } }) === false, '非主动载体不算星纹牌');

const counts = view.counts;
ok(counts['全部'] === 6 && counts['攻击'] === 2 && counts['动作'] === 2 && counts['被动'] === 1 && counts['生产'] === 1,
    '筛选计数由真实技能动态算出', counts);
ok(Object.values(counts).reduce((sum, n, i) => sum + (ARCHIVE_FILTERS[i] === '全部' ? 0 : n), 0) === counts['全部'],
    '各分类计数之和等于全部技能数', counts);

const soloView = buildArchiveSkillView([realAttack], { id: 'hero:主角' });
ok(soloView.counts['全部'] === 1 && soloView.counts['攻击'] === 1 && soloView.counts['动作'] === 0,
    '技能数组变化时计数随之变化（不写死）', soloView.counts);
const wildView = buildArchiveSkillView(['只有名字的旧技能', 42, null], { id: 'hero:主角' });
ok(wildView.items.length === 2 && wildView.items.every((it) => it.kind === 'legacy'),
    '未知/原始值技能降级为旧牌而不崩', wildView.items.map((it) => it.raw && it.raw.name));
excludes(JSON.stringify(view), 'STARCARDS', '档案视图不含演示 STARCARDS');
excludes(JSON.stringify(view), '"use":', '档案视图不含演示 use 结算字段');
excludes(JSON.stringify(view), 'cardTypeByTitle', '档案视图不含演示标题映射');

/* ------------------------------ 2) 筛选 / 网格标记 ------------------------------ */
const chips = archiveChipsHtml(view, '攻击');
contains(chips, '全部 6', '筛选条显示真实全部计数');
contains(chips, '攻击 2', '筛选条显示真实攻击计数');
contains(chips, '动作 2', '筛选条显示真实动作计数');
contains(chips, '被动 1', '筛选条显示真实被动计数');
contains(chips, '生产 1', '筛选条显示真实生产计数');
contains(chips, 'data-wv-skillfilter="攻击"', '筛选按钮保留既有 data 契约');
contains(chips, 'aria-pressed="true"', '当前筛选有按压语义');

const renderLegacy = (raw) => `<button type="button" class="wv-skcard" data-wv-open="${raw.name}" data-wv-src="skill">旧牌</button>`;
const attackCard = starItems.find((it) => it.card.slot === 'attack').card;
const allGrid = archiveGridHtml(view, '全部', attackCard.id, renderLegacy);
ok((allGrid.match(/class="star-card-btn/g) || []).length === 2, '全部筛选显示 2 张星纹主动牌', allGrid.slice(0, 120));
ok((allGrid.match(/class="wv-skcard"/g) || []).length === 4, '全部筛选同时显示 4 张旧技能牌');
contains(allGrid, `data-star-id="${attackCard.id}"`, '星纹牌按钮用稳定 data-star-id');
contains(allGrid, 'aria-pressed="true"', '选中牌输出 aria-pressed=true');
excludes(allGrid, 'data-star-role-card', '不使用原型下标身份');
excludes(allGrid, 'data-card-index', '不使用数组下标标记');
const attackGrid = archiveGridHtml(view, '攻击', '', renderLegacy);
ok((attackGrid.match(/class="star-card-btn/g) || []).length === 1 && (attackGrid.match(/class="wv-skcard"/g) || []).length === 1,
    '攻击筛选下星纹牌与旧牌计数/显示一致', { star: (attackGrid.match(/class="star-card-btn/g) || []).length, legacy: (attackGrid.match(/class="wv-skcard"/g) || []).length });
const filtered = filterArchiveItems(view, '动作');
ok(filtered.length === 2 && filtered.every((it) => it.category === '动作'), 'filterArchiveItems 按真实分类过滤', filtered.map((it) => it.category));
contains(archiveGridHtml(view, '不存在的分类', '', renderLegacy), '', '未知筛选值安全返回空');

/* ------------------------------ 3) 技能梗概浮层用 briefHtml ------------------------------ */
const popHtml = archivePopoverHtml(attackCard);
contains(popHtml, '技能梗概', '梗概浮层有标题');
contains(popHtml, '<div class="role-pop-body">' + briefHtml(attackCard), '梗概正文直接使用共享 briefHtml');
contains(popHtml, '霜刃回旋', '梗概显示当前技能名');
contains(popHtml, '［攻击：22 SP］', '梗概显示真实消耗');
contains(popHtml, '再点一次牌面进入星纹展示', '梗概保留再次点击提示');
excludes(popHtml, 'star-detail-doc', '梗概不铺完整星纹数值链');
excludes(popHtml, 'chain-row', '梗概不铺完整效果链');
const evilSkill = snapshotSkill({
    name: '<img src=x onerror=alert(1)>', quality: '普通', type: '主动', kind: 'atk',
    power: 10, cost: { mp: 1, sp: 0 }, target: '单体敌方',
    tags: ['力量', '单体敌方', '核心功能：伤害'], desc: '<script>alert("desc")</script>',
    effect: '对［单体敌方］造成［100%灼热伤害］', elements: 'Ⅰ火',
});
const evilView = buildArchiveSkillView([evilSkill], { id: 'hero:主角' });
const evilCard = evilView.items.find((it) => it.kind === 'star').card;
const evilPop = archivePopoverHtml(evilCard);
excludes(evilPop, '<img src=x onerror=alert(1)>', '梗概转义恶意技能名');
excludes(evilPop, '<script>alert("desc")</script>', '梗概转义恶意描述');
contains(evilPop, '&lt;img src=x onerror=alert(1)&gt;', '恶意名称以转义实体展示');

/* ------------------------------ 4) 浮层左右/夹边定位 ------------------------------ */
const anchor = (left, right, top = 120) => ({ left, right, top, bottom: top + 200, width: right - left, height: 200 });
const wide = { width: 1200, height: 800 };
const g0 = archivePopoverGeometry({ anchor: anchor(100, 240), viewport: wide, column: 0, popoverHeight: 200 });
ok(g0.side === 'right' && g0.left === 250 && g0.width === 300, '左列在右侧展开', g0);
const g1 = archivePopoverGeometry({ anchor: anchor(430, 570), viewport: wide, column: 1, popoverHeight: 200 });
ok(g1.side === 'right' && g1.left === 580, '中列在右侧展开', g1);
const g2 = archivePopoverGeometry({ anchor: anchor(860, 1000), viewport: wide, column: 2, popoverHeight: 200 });
ok(g2.side === 'left' && g2.left === 550 && g2.left + g2.width <= 1200 - 8, '最右列在左侧展开且不越界', g2);

const narrow = { width: 390, height: 844 };
const n2 = archivePopoverGeometry({ anchor: anchor(258, 368), viewport: narrow, column: 2, popoverHeight: 260 });
ok(n2.side === 'left' && n2.left >= 8 && n2.left + n2.width <= 390 - 8, '窄屏最右列仍左侧展开且夹进可视区', n2);
const n0 = archivePopoverGeometry({ anchor: anchor(22, 132), viewport: narrow, column: 0, popoverHeight: 260 });
ok(n0.side === 'right' && n0.left >= 8 && n0.left + n0.width <= 390 - 8, '窄屏左列仍右侧展开且夹进可视区', n0);

const tiny = { width: 280, height: 640 };
const t2 = archivePopoverGeometry({ anchor: anchor(178, 268), viewport: tiny, column: 2, popoverHeight: 260 });
ok(t2.side === 'left', '空间很小时仍优先保持最右列左侧', t2);
ok(t2.left >= 8 && t2.left + t2.width <= 280 - 8, '空间很小时不裁切到视口外', t2);
const leftEdge = archivePopoverGeometry({ anchor: anchor(5, 100), viewport: { width: 500, height: 800 }, column: 2, popoverHeight: 200 });
ok(leftEdge.side === 'right' && leftEdge.left >= 8 && leftEdge.left + leftEdge.width <= 500 - 8,
    '首选侧完全没有空间时才翻到另一侧并夹住', leftEdge);

const bottom = archivePopoverGeometry({ anchor: anchor(100, 240, 700), viewport: wide, column: 0, popoverHeight: 300 });
ok(bottom.top === 800 - 8 - 300 && bottom.top >= 8, '浮层垂直夹在可视区内', bottom);
const topEdge = archivePopoverGeometry({ anchor: anchor(100, 240, 2), viewport: wide, column: 0, popoverHeight: 300 });
ok(topEdge.top === 8, '浮层顶部不超出视口', topEdge);
const thin = archivePopoverGeometry({ anchor: anchor(10, 90), viewport: { width: 100, height: 400 }, column: 0, popoverHeight: 120 });
ok(thin.width <= 100 - 16 && thin.left === 8 && thin.left + thin.width <= 100 - 8, '极窄视口限宽且夹边', thin);

/* ------------------------------ 5) 样式 / 挂载层 / 沙箱 ------------------------------ */
const styleText = archiveStyleText();
contains(styleText, '.star-card', '样式包含共享星纹卡面');
contains(styleText, '.brief-skill', '样式包含共享简明信息');
contains(styleText, 'grid-template-columns:repeat(3,minmax(0,1fr))!important', '技能网格强制三列');
excludes(styleText, 'repeat(auto-fill', '档案样式不出现自动列数覆盖三列');
contains(styleText, '.star-role-pop{position:fixed;z-index:10040', '梗概浮层固定定位且层级高于面板');
contains(styleText, '.star-modal{z-index:10050}', '星纹展示层层级高于面板');
contains(styleText, '@media(max-width:520px)', '窄屏只收 gap 不改列数');
excludes(styleText, 'STARCARDS', '样式不含演示数据');
excludes(styleText, 'ARCANA', '样式不含旧演示顶标');

const styleDocIds = new Map();
const createdStyles = [];
const styleDoc = {
    getElementById(id) { return styleDocIds.get(id) || null; },
    createElement(tag) { return { tagName: tag, id: '', textContent: '', parentNode: null }; },
    head: { appendChild(el) { createdStyles.push(el); styleDocIds.set(el.id, el); el.parentNode = { removeChild() {} }; } },
};
const firstStyle = ensureArchiveStyle(styleDoc);
ok(!!firstStyle && createdStyles.length === 1 && firstStyle.textContent === styleText, '首次挂载注入档案星纹样式');
ok(ensureArchiveStyle(styleDoc) === firstStyle && createdStyles.length === 1, '重复挂载不重复注入样式');

const layerHtml = archiveLayerHtml();
contains(layerHtml, `id="${STAR_ARCHIVE_POPOVER_ID}"`, '挂载层提供技能梗概浮层容器');
contains(layerHtml, 'role="region" aria-label="技能梗概"', '梗概浮层有可读语义');
contains(layerHtml, 'role="dialog" aria-modal="true"', '完整星纹展示层为模态对话框');
contains(layerHtml, 'id="starModal"', '复用 B 的展示层 id');
contains(layerHtml, 'id="starFrame"', '复用 B 的展示 iframe');
contains(layerHtml, 'id="starSideBody"', '复用 B 的展示侧栏');
contains(layerHtml, 'id="starBack"', '复用 B 的返回按钮');
contains(layerHtml, '← 返回角色档案', '返回按钮文字为角色档案');
contains(layerHtml, 'sandbox="allow-scripts"', '展示 iframe 使用 B 的沙箱策略');
excludes(layerHtml, 'allow-same-origin', '展示 iframe 不授予同源权限');
excludes(layerHtml, 'STARCARDS', '挂载层不含演示卡');
ok(ARCHIVE_GRID_CLASS === 'star-archive-grid' && STAR_ARCHIVE_GRID_CLASS === ARCHIVE_GRID_CLASS, '网格类名常量一致');

/* ------------------------------ 6) DOM 控制器（最小桩，不用真实浏览器） ------------------------------ */
function makeEventTarget(extra = {}) {
    const handlers = new Map();
    return Object.assign({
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
    }, extra);
}

function makeCardButton(id, rect, grid) {
    const attrs = new Map([['data-star-id', id]]);
    const classes = new Set();
    const btn = {
        attrs,
        focusCount: 0,
        getAttribute(key) { return attrs.has(key) ? attrs.get(key) : null; },
        setAttribute(key, value) { attrs.set(key, String(value)); },
        removeAttribute(key) { attrs.delete(key); },
        classList: {
            toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
        },
        hasClass(name) { return classes.has(name); },
        getBoundingClientRect() { return rect; },
        focus() { btn.focusCount++; },
        closest(selector) { return selector === '.' + ARCHIVE_GRID_CLASS ? grid : null; },
    };
    return btn;
}

const grid = { children: [] };
const attackItem = starItems.find((it) => it.card.slot === 'attack');
const actionItem = starItems.find((it) => it.card.slot === 'action');
const attackBtn = makeCardButton(attackItem.card.id, anchor(100, 210, 120), grid);
const actionBtn = makeCardButton(actionItem.card.id, anchor(260, 370, 120), grid);
// 混合布局里旧牌也占格子：attack 在第 0 列，action 在第 2 列（最右列）。
const legacySlots = [null, null, null, null].map(() => ({ kind: 'legacy' }));
grid.children = [attackBtn, legacySlots[0], actionBtn, legacySlots[1], legacySlots[2], legacySlots[3]];

const host = {
    querySelectorAll(selector) {
        return selector === '[data-star-id]' ? [attackBtn, actionBtn] : [];
    },
};

const modalStub = makeEventTarget({ hidden: true });
const frameStub = makeEventTarget({
    srcdoc: '',
    contentWindow: { postMessage() {} },
});
const sideStub = { innerHTML: '', scrollTop: 0 };
const backStub = makeEventTarget({ textContent: '', focusCount: 0, focus() { backStub.focusCount++; } });
const popoverStub = {
    hidden: true,
    innerHTML: '',
    className: '',
    style: {},
    offsetHeight: 150,
};
const styleStub = { id: STAR_ARCHIVE_STYLE_ID, parentNode: null };
const idMap = new Map([
    [STAR_ARCHIVE_POPOVER_ID, popoverStub],
    ['starModal', modalStub],
    ['starFrame', frameStub],
    ['starSideBody', sideStub],
    ['starBack', backStub],
    [STAR_ARCHIVE_STYLE_ID, styleStub],
]);
const fakeDoc = makeEventTarget({
    getElementById(id) { return idMap.get(id) || null; },
    body: { appendChild() {} },
});
const fakeWin = makeEventTarget({ innerWidth: 390, innerHeight: 844 });

const controller = createStarArchiveController({ doc: fakeDoc, win: fakeWin });
ok(controller.attach(host) === true, '控制器可挂载');
ok(fakeDoc.count() === 3 && fakeWin.count() === 2 && modalStub.count() === 1 && frameStub.count() === 1 && backStub.count() === 1,
    '挂载注册点击/键盘/滚动/缩放与展示层监听', { doc: fakeDoc.count(), win: fakeWin.count() });
ok(controller.prepare({ host, view, filter: '全部', active: true }) === '', '初始无选中');
ok(controller.afterPaint() === false && popoverStub.hidden === true, '初始不显示梗概');

/* 第一次点击：选中 + 梗概浮层 */
ok(controller.handleCardClick(attackBtn) === true, '第一次点牌返回已处理');
ok(controller.getSelectedId() === attackItem.card.id, '选中态用稳定卡牌 id');
ok(attackBtn.getAttribute('aria-pressed') === 'true' && actionBtn.getAttribute('aria-pressed') === 'false', '按钮按压语义按稳定 id 更新');
ok(popoverStub.hidden === false && popoverStub.innerHTML.includes('技能梗概') && popoverStub.innerHTML.includes('霜刃回旋'),
    '第一次点牌显示技能梗概浮层');
contains(popoverStub.innerHTML, '［攻击：22 SP］', '梗概显示真实消耗');
ok(popoverStub.className.includes('open-right'), '左列选中浮层在右侧', popoverStub.className);
ok(Number(popoverStub.offsetHeight) === 150 && popoverStub.style.left === '202px' && popoverStub.style.width === '180px',
    '窄屏右侧空间不足时保持右展、限宽并夹进视口', popoverStub.style);
ok(parseInt(popoverStub.style.left, 10) + parseInt(popoverStub.style.width, 10) <= 390 - 8,
    '梗概浮层右缘不超出可视区', popoverStub.style);

/* 最右列（混合布局中第 2 列）：左侧展开 */
ok(controller.handleCardClick(actionBtn) === true, '点另一张牌切换选中');
ok(controller.getSelectedId() === actionItem.card.id && attackBtn.getAttribute('aria-pressed') === 'false'
    && actionBtn.getAttribute('aria-pressed') === 'true', '切换选中不残留上一张');
ok(popoverStub.className.includes('open-left'), '最右列选中浮层在左侧', popoverStub.className);
ok(popoverStub.style.left === '8px' && popoverStub.style.width === '242px', '窄屏最右列左侧限宽并夹进视口', popoverStub.style);
ok(popoverStub.innerHTML.includes('回风护幕') && !popoverStub.innerHTML.includes('霜刃回旋'), '梗概内容跟随当前选中牌');

/* 再点已选牌面：打开 B 的完整星纹展示 */
const beforeFocus = backStub.focusCount;
ok(controller.handleCardClick(actionBtn) === true, '再点已选牌面打开完整星纹');
ok(modalStub.hidden === false, '完整星纹展示层显示');
ok(frameStub.srcdoc === buildStarDisplayDoc(actionItem.card), '展示 iframe 文档由当前真实卡运行时生成');
ok(sideStub.innerHTML === detailHtml(actionItem.card), '展示侧栏使用完整星纹数值链');
ok(backStub.textContent === '← 返回角色档案', '返回按钮文字为角色档案');
ok(backStub.focusCount === beforeFocus + 1, '打开展示后焦点到返回按钮');
ok(popoverStub.hidden === true, '打开完整展示时隐藏梗概浮层');

/* 返回：恢复选中与梗概 */
const focusBeforeClose = actionBtn.focusCount;
ok(controller.handleKeydown({ key: 'Escape' }) === true, 'Esc 关闭完整展示');
ok(modalStub.hidden === true && controller.getSelectedId() === actionItem.card.id, '返回后保留选中');
ok(popoverStub.hidden === false && popoverStub.innerHTML.includes('回风护幕'), '返回后恢复梗概浮层');
ok(actionBtn.focusCount > focusBeforeClose, '返回后焦点回到牌面按钮');

/* 筛选变化清选择（即使新筛选仍包含该牌） */
controller.handleCardClick(actionBtn);
ok(controller.prepare({ host, view, filter: '动作', active: true }) === '', '筛选变化清空选中');
ok(popoverStub.hidden === true && actionBtn.getAttribute('aria-pressed') === 'false', '筛选变化收起梗概并取消按压');
ok(filterArchiveItems(view, '动作').some((it) => it.card && it.card.id === actionItem.card.id),
    '被清除的选中牌在新筛选里仍可见（证明是筛选变化主动清选择）');

/* 点外部 / 点内部 / 滚动 / 缩放 / 非技能页签 */
controller.prepare({ host, view, filter: '全部', active: true });
controller.handleCardClick(attackBtn);
const insidePopover = { closest(selector) { return selector === '.star-role-pop' ? popoverStub : null; } };
ok(controller.handleDocumentClick({ target: insidePopover }) === false && controller.getSelectedId() === attackItem.card.id,
    '点梗概内部不收起');
ok(controller.handleDocumentClick({ target: { closest() { return null; } } }) === true, '点外部收起梗概');
ok(controller.getSelectedId() === '' && popoverStub.hidden === true && attackBtn.getAttribute('aria-pressed') === 'false',
    '点外部后清除选中态');

controller.handleCardClick(attackBtn);
ok(controller.handleScroll({ target: insidePopover }) === false && controller.getSelectedId() === attackItem.card.id,
    '梗概内部滚动不收起');
ok(controller.handleScroll({ target: {} }) === true && controller.getSelectedId() === '', '页面滚动收起梗概');
controller.handleCardClick(attackBtn);
ok(controller.handleResize() === true && controller.getSelectedId() === '', '缩放收起梗概');

controller.handleCardClick(attackBtn);
ok(controller.prepare({ host, view, filter: '全部', active: false }) === '', '切离技能页签清选择并收起');
ok(popoverStub.hidden === true, '非技能页签不显示梗概');

/* 展示打开时缩放/Esc 语义 */
controller.prepare({ host, view, filter: '全部', active: true });
controller.handleCardClick(attackBtn);
controller.handleCardClick(attackBtn);
ok(modalStub.hidden === false && controller.handleResize() === false && controller.getSelectedId() === attackItem.card.id,
    '完整展示打开时缩放不误清选中');
ok(controller.handleKeydown({ key: 'Escape' }) === true && modalStub.hidden === true, 'Esc 先关完整展示');
ok(controller.getSelectedId() === attackItem.card.id && popoverStub.hidden === false, 'Esc 关展示后恢复梗概');
controller.handleKeydown({ key: 'Escape' });
ok(controller.getSelectedId() === '' && popoverStub.hidden === true, '梗概打开时 Esc 收起并清选择');

/* 销毁清理 */
controller.handleCardClick(attackBtn);
controller.destroy();
ok(fakeDoc.count() === 0 && fakeWin.count() === 0 && modalStub.count() === 0 && frameStub.count() === 0 && backStub.count() === 0,
    'destroy 清理全部监听', { doc: fakeDoc.count(), win: fakeWin.count(), modal: modalStub.count(), frame: frameStub.count(), back: backStub.count() });
ok(frameStub.srcdoc === '' && controller.getSelectedId() === '' && popoverStub.hidden === true,
    'destroy 清空展示内容与状态');
ok(controller.handleKeydown({ key: 'Escape' }) === false, 'destroy 后不再响应交互');

console.log(`角色档案星纹接入测试：${pass} 通过 / ${fail} 失败`);
if (fail) {
    failures.forEach((line) => console.log('  [FAIL] ' + line));
    process.exit(1);
}
console.log('✅ ui/character_star_archive.js：真实技能动态星纹、左右梗概、展示返回、筛选与收起规则通过');
