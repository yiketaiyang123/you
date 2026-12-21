/**
 * ui/character_star_archive.js
 * 正式角色档案技能区的星纹接入（席位 D）。
 *
 * 职责边界：
 *   - 真实角色技能数组 → 共享 `buildStarCards`（ui/star_card_model.js）→ 动态分类/计数/筛选；
 *   - 只有「真实主动攻击/动作 + 真实有效元素解析」才呈现星纹牌面；
 *     旧技能（无元素）与被动/生产/物品等非主动载体继续走角色档案原本的旧技能牌/旧详情；
 *   - 技能梗概浮层复用 `briefHtml`，完整星纹展示复用 `starDisplayModalHTML` +
 *     `createStarDisplay`（安全消息与 iframe sandbox 由 B 的模块负责），不复制公式、不读演示数据。
 *
 * 本文件不修改共享星纹组件/规则/引擎：纯函数部分（分类/计数/定位/标记）可在 Node 直接测；
 * DOM 控制器只做挂载与事件协调，浮层与展示层挂到 document.body，避免被面板 tab/overflow 裁切。
 */
import {
    buildStarCard,
    buildStarCards,
} from './star_card_model.js';
import {
    faceButtonHtml,
    briefHtml,
    escapeHtml,
    findCardButton,
    updateCardButtons,
} from './star_card_view.js';
import {
    STAR_DISPLAY_IDS,
    starDisplayModalHTML,
    createStarDisplay,
} from './star_display_frame.js';
import { STAR_CARD_CSS } from './star_card_style.js';

export const STAR_ARCHIVE_STYLE_ID = 'star-archive-style';
export const STAR_ARCHIVE_LAYERS_ID = 'star-archive-layers';
export const STAR_ARCHIVE_POPOVER_ID = 'starRolePopover';
export const ARCHIVE_GRID_CLASS = 'star-archive-grid';
export const STAR_ARCHIVE_GRID_CLASS = ARCHIVE_GRID_CLASS;
export const ARCHIVE_COLUMNS = 3;
export const ARCHIVE_FILTERS = ['全部', '攻击', '动作', '被动', '生产'];

export const ARCHIVE_POPOVER_DEFAULTS = Object.freeze({
    gap: 10,
    edge: 8,
    preferredWidth: 300,
    minWidth: 180,
});

/* ------------------------------ 分类 / 计数 ------------------------------ */

/**
 * 旧技能牌沿用角色档案既有分类规则（不改变旧数据语义）。
 * 星纹牌只用真实主动攻击/动作两种载体，其余继续按旧牌归类。
 */
export function archiveLegacyKind(skill) {
    const it = skill && typeof skill === 'object' ? skill : {};
    if (it.craftOnly) return '生产';
    if (it.passive) return '被动';
    if (it.kind === 'act') return '动作';
    if (it.kind === 'atk') return '攻击';
    const tags = Array.isArray(it.tags) ? it.tags.join(' ') : String(it.tags || '');
    const text = tags + ' ' + String(it.type || '');
    if (/被动/.test(text)) return '被动';
    if (/攻击|伤害|攻击技/.test(text)) return '攻击';
    return '动作';
}

/**
 * 稳定角色 ID：主角用快照里的角色层键（heroName / discovered.heroKey），
 * 队友用关系列表键（companion）。不使用玩家显示名、技能名或数组下标。
 */
export function archiveOwnerId(snapshot, companion) {
    if (typeof companion === 'string' && companion.trim()) return 'companion:' + companion.trim();
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
    const candidates = [
        snap.heroKey,
        snap.heroName,
        snap.discovered && snap.discovered.heroKey,
        snap.source && snap.source.heroKey,
    ];
    for (const value of candidates) {
        if (typeof value === 'string' && value.trim()) return 'hero:' + value.trim();
    }
    return 'hero:hero';
}

/** 已定星纹 UI 只承诺真实主动攻击/动作；且必须真有有效元素解析结果，不硬映射旧卡。 */
export function isStarArchiveCard(card) {
    if (!card || typeof card !== 'object') return false;
    if (card.slot !== 'attack' && card.slot !== 'action') return false;
    if (!card.id) return false;
    if (!card.elementValid) return false;
    if (!card.resolved || card.resolved.valid === false) return false;
    return true;
}

function archiveCategoryOf(card, raw) {
    if (isStarArchiveCard(card)) return card.slot === 'attack' ? '攻击' : '动作';
    return archiveLegacyKind(raw);
}

/**
 * 真实技能数组 → 档案显示项：
 *   - 每项保留原始技能对象（旧牌/旧详情照旧用）与稳定 id；
 *   - 星纹牌走 buildStarCards 的共享结果；
 *   - 分类/计数实时从当前技能数组算，不写死 6/2/4/0/0，不丢旧技能。
 */
export function buildArchiveSkillView(skills, owner) {
    const list = Array.isArray(skills)
        ? skills
        : (skills && typeof skills === 'object' ? Object.values(skills) : []);
    const normalized = list
        .filter((skill) => skill !== null && skill !== undefined)
        .map((skill) => (skill && typeof skill === 'object' ? skill : { name: String(skill) }));
    // 共享构建入口（稳定 id 去重）；同时保留 raw→card 的稳定 id 关联，不以数组下标做身份。
    const cards = buildStarCards(normalized, owner);
    const sharedById = new Map();
    for (const card of cards) sharedById.set(card.id, card);

    const items = [];
    const seen = new Set();
    for (const raw of normalized) {
        const built = buildStarCard(raw, owner);
        if (!built) continue;
        if (seen.has(built.id)) continue;
        seen.add(built.id);
        const card = sharedById.get(built.id) || built;
        const star = isStarArchiveCard(card);
        items.push({
            key: card.id,
            kind: star ? 'star' : 'legacy',
            category: archiveCategoryOf(card, raw),
            card: star ? card : null,
            starCard: card,
            raw,
        });
    }

    const counts = { 全部: items.length, 攻击: 0, 动作: 0, 被动: 0, 生产: 0 };
    for (const item of items) {
        if (Object.prototype.hasOwnProperty.call(counts, item.category)) counts[item.category]++;
    }
    const ownerId = owner && typeof owner === 'object'
        ? String(owner.id || owner.name || '')
        : String(owner || '');
    return { ownerId, cards, items, counts };
}

export function filterArchiveItems(view, filter) {
    const items = view && Array.isArray(view.items) ? view.items : [];
    const key = filter == null || filter === '' ? '全部' : String(filter);
    if (key === '全部') return items.slice();
    return items.filter((item) => item && item.category === key);
}

/* ------------------------------ 标记输出 ------------------------------ */

export function archiveChipsHtml(view, activeFilter) {
    const counts = view && view.counts ? view.counts : {};
    const active = activeFilter == null || activeFilter === '' ? '全部' : String(activeFilter);
    return ARCHIVE_FILTERS.map((label) => {
        const n = Number(counts[label]);
        const count = Number.isFinite(n) ? n : 0;
        const on = active === label;
        return `<button type="button" class="wv-chip${on ? ' on' : ''}" data-wv-skillfilter="${escapeHtml(label)}" aria-pressed="${on ? 'true' : 'false'}">${escapeHtml(label)} ${count}</button>`;
    }).join('');
}

/**
 * 技能网格内容：星纹牌按钮与旧技能牌可混合共存。
 * 一排三列由 CSS（star-archive-grid）保证；身份只用稳定 data-star-id。
 */
export function archiveGridHtml(view, filter, selectedId, renderLegacyCard) {
    const shown = filterArchiveItems(view, filter);
    const selected = selectedId == null ? '' : String(selectedId);
    return shown.map((item) => {
        if (item.kind === 'star' && item.card) {
            return faceButtonHtml(item.card, {
                selected: selected !== '' && selected === item.card.id,
                surface: 'archive',
            });
        }
        return typeof renderLegacyCard === 'function' ? renderLegacyCard(item.raw) : '';
    }).filter(Boolean).join('');
}

/** 技能梗概浮层：只读视图，正文走共享 briefHtml（与交战右框同源）。 */
export function archivePopoverHtml(card) {
    return '<div class="role-pop-kicker">技能梗概</div>'
        + '<div class="role-pop-body">' + briefHtml(card) + '</div>'
        + '<div class="role-pop-hint">再点一次牌面进入星纹展示</div>';
}

/* ------------------------------ 浮层定位 ------------------------------ */

function finiteOr(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    if (max < min) return min;
    return Math.max(min, Math.min(value, max));
}

/**
 * 技能梗概浮层定位（纯函数，便于 Node 测试）：
 *   - 左列/中列优先在牌面右侧；最右列优先在牌面左侧；
 *   - 视口不足时优先保持既定一侧，限宽并夹进可视区；只有在首选侧几乎没空间
 *     且另一侧更宽时才翻到另一侧；
 *   - 垂直方向夹在可视区内。固定定位使用视口坐标。
 */
export function archivePopoverGeometry(input = {}) {
    const anchor = input.anchor && typeof input.anchor === 'object' ? input.anchor : {};
    const viewport = input.viewport && typeof input.viewport === 'object' ? input.viewport : {};
    const gap = finiteOr(input.gap, ARCHIVE_POPOVER_DEFAULTS.gap);
    const edge = finiteOr(input.edge, ARCHIVE_POPOVER_DEFAULTS.edge);
    const preferredWidth = finiteOr(input.preferredWidth, ARCHIVE_POPOVER_DEFAULTS.preferredWidth);
    const minWidth = finiteOr(input.minWidth, ARCHIVE_POPOVER_DEFAULTS.minWidth);
    const vw = Math.max(0, finiteOr(viewport.width, 0));
    const vh = Math.max(0, finiteOr(viewport.height, 0));

    const anchorLeft = finiteOr(anchor.left, 0);
    const anchorRight = anchor.right != null
        ? finiteOr(anchor.right, anchorLeft)
        : anchorLeft + finiteOr(anchor.width, 0);
    const anchorTop = finiteOr(anchor.top, 0);
    const columnRaw = Math.trunc(finiteOr(input.column, 0));
    const column = ((columnRaw % ARCHIVE_COLUMNS) + ARCHIVE_COLUMNS) % ARCHIVE_COLUMNS;

    const preferredSide = column === 2 ? 'left' : 'right';
    const spaceRight = Math.max(0, vw - edge - (anchorRight + gap));
    const spaceLeft = Math.max(0, anchorLeft - gap - edge);
    const prefSpace = preferredSide === 'left' ? spaceLeft : spaceRight;
    const otherSide = preferredSide === 'left' ? 'right' : 'left';
    const otherSpace = otherSide === 'left' ? spaceLeft : spaceRight;

    let side = preferredSide;
    if (prefSpace < minWidth && otherSpace > prefSpace) side = otherSide;
    const sideSpace = side === 'left' ? spaceLeft : spaceRight;

    const maxWidth = Math.max(0, vw - edge * 2);
    let width = Math.min(preferredWidth, Math.max(minWidth, sideSpace));
    width = Math.min(width, maxWidth);
    if (width < 0) width = 0;
    if (width === 0 && maxWidth > 0) width = Math.min(preferredWidth, maxWidth);

    let left = side === 'left' ? anchorLeft - gap - width : anchorRight + gap;
    left = clamp(left, edge, Math.max(edge, vw - edge - width));

    const popHeight = Math.max(0, finiteOr(input.popoverHeight, 0));
    let top = anchorTop;
    top = clamp(top, edge, Math.max(edge, vh - edge - popHeight));

    return {
        side,
        left: Math.round(left),
        top: Math.round(top),
        width: Math.round(width),
    };
}

/* ------------------------------ 样式与层标记 ------------------------------ */

export const STAR_ARCHIVE_CSS = `
/* ---------- 角色档案技能区：一排三列（窄屏仍三列） ---------- */
.wv-root .wv-skillgrid.star-archive-grid{
  display:grid!important;
  grid-template-columns:repeat(3,minmax(0,1fr))!important;
  gap:10px!important;
  padding-top:2px!important;
  align-content:start!important;
}
.wv-root .star-archive-grid .star-card-btn{
  width:100%!important;min-width:0!important;max-width:none!important;
  flex:0 0 auto;padding:0;margin:0;border:0;background:none;color:inherit;
}
.wv-root .star-archive-grid .star-card-btn[aria-pressed="true"]{
  color:inherit;background:none;border:0;
}
.wv-root .star-archive-grid .star-card-btn[aria-pressed="true"] .star-card{
  box-shadow:0 0 0 2px #ffe2a1,0 0 34px color-mix(in srgb,var(--rune) 62%,transparent),0 20px 50px #000c;
}
.wv-root .star-archive-grid .star-card-btn:focus-visible{outline:2px solid #ffe4a1;outline-offset:4px}
.wv-root .star-archive-grid .wv-empty{grid-column:1/-1}
@media(max-width:520px){
  .wv-root .wv-skillgrid.star-archive-grid{gap:6px!important}
}

/* ---------- 技能梗概浮层（挂 body 层、fixed 定位，不被面板裁切） ---------- */
.star-role-pop{position:fixed;z-index:10040;box-sizing:border-box;max-height:min(68vh,520px);overflow-y:auto;padding:11px 14px 10px;border:1px solid #6d583e;border-radius:10px;background:linear-gradient(160deg,#1d1b24,#0d0f17 78%);box-shadow:0 24px 60px #000d,0 0 32px #b88c4724;color:#d8ccb8;scrollbar-width:thin;scrollbar-color:#6b5a48 transparent}
.star-role-pop[hidden]{display:none}
.star-role-pop::before{content:"";position:absolute;top:22px;width:10px;height:10px;background:#191821;border-left:1px solid #6d583e;border-top:1px solid #6d583e;transform:rotate(-45deg)}
.star-role-pop.open-right::before{left:-6px}
.star-role-pop.open-left::before{right:-6px;transform:rotate(135deg)}
.role-pop-kicker{font:10px Georgia,"Microsoft YaHei";letter-spacing:2px;color:#b69b6b;padding-bottom:5px;margin-bottom:7px;border-bottom:1px solid #322a22}
.role-pop-body .brief-name{font-size:18px}
.role-pop-hint{margin-top:8px;padding-top:7px;border-top:1px solid #2d2832;font-size:10px;line-height:1.5;color:#8d806d}

/* ---------- 星纹展示层在插件面板之上（面板 z-index:10001） ---------- */
.star-modal{z-index:10050}
`;

export function archiveStyleText() {
    return STAR_CARD_CSS + '\n' + STAR_ARCHIVE_CSS;
}

export function ensureArchiveStyle(doc) {
    if (!doc || typeof doc.getElementById !== 'function') return null;
    const existing = doc.getElementById(STAR_ARCHIVE_STYLE_ID);
    if (existing) return existing;
    const head = doc.head || (doc.documentElement && doc.documentElement.firstChild) || null;
    if (!head || typeof doc.createElement !== 'function' || typeof head.appendChild !== 'function') return null;
    const style = doc.createElement('style');
    style.id = STAR_ARCHIVE_STYLE_ID;
    style.textContent = archiveStyleText();
    head.appendChild(style);
    return style;
}

/** 浮层与展示层标记（挂到 body 层一次；完整展示结构由 B 的 starDisplayModalHTML 提供）。 */
export function archiveLayerHtml() {
    return `<div class="star-role-pop" id="${STAR_ARCHIVE_POPOVER_ID}" hidden role="region" aria-label="技能梗概"></div>`
        + starDisplayModalHTML({
            backLabel: '← 返回角色档案',
            kicker: '星纹展示',
            kickerSub: '仅展示当前技能',
        });
}

/* ------------------------------ DOM 控制器 ------------------------------ */

/**
 * 角色档案星纹交互控制器。
 *   - 选中态/梗概浮层/展示层都按稳定卡牌 id 协调；
 *   - 再点已选牌面 → B 的 createStarDisplay 打开完整星纹；返回后恢复选中与梗概；
 *   - 点外部 / Esc / 滚动 / 缩放收起梗概；筛选/切页签由 prepare() 清选择。
 * options: { doc?, win? }（测试可注入最小桩；正式页用当前 document/window）
 */
export function createStarArchiveController(options = {}) {
    const doc = options.doc || (typeof document !== 'undefined' ? document : null);
    const win = options.win || (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);

    const state = {
        host: null,
        view: null,
        filter: null,
        active: true,
        selectedId: '',
        popoverOpen: false,
        displayOpen: false,
        attached: false,
        popover: null,
        modal: null,
        display: null,
        layerRoot: null,
        styleEl: null,
    };
    const disposers = [];
    let listenersBound = false;

    function listen(target, type, handler, capture) {
        if (!target || typeof target.addEventListener !== 'function') return;
        target.addEventListener(type, handler, capture === true);
        disposers.push(() => {
            try {
                if (typeof target.removeEventListener === 'function') {
                    target.removeEventListener(type, handler, capture === true);
                }
            } catch (_) { /* ignore */ }
        });
    }

    function emitSelection() {
        if (state.host) {
            try { updateCardButtons(state.host, { selectedId: state.selectedId || null }); } catch (_) { /* ignore */ }
        }
    }

    function hidePopover() {
        if (state.popover) {
            try { state.popover.hidden = true; } catch (_) { /* ignore */ }
        }
    }

    function findButton(id) {
        if (!id || !state.host) return null;
        try { return findCardButton(state.host, id); } catch (_) { return null; }
    }

    function findSelectedEntry() {
        if (!state.selectedId || !state.view || !Array.isArray(state.view.items)) return null;
        const filter = state.filter == null || state.filter === '' ? '全部' : String(state.filter);
        const item = state.view.items.find((entry) => entry
            && entry.kind === 'star'
            && entry.card
            && entry.card.id === state.selectedId
            && (filter === '全部' || entry.category === filter));
        return item && item.card ? item : null;
    }

    function cardById(id) {
        if (!id || !state.view || !Array.isArray(state.view.items)) return null;
        const item = state.view.items.find((entry) => entry && entry.kind === 'star' && entry.card && entry.card.id === id);
        return item && item.card ? item.card : null;
    }

    function lookupLayers() {
        if (!doc || typeof doc.getElementById !== 'function') return null;
        const popover = doc.getElementById(STAR_ARCHIVE_POPOVER_ID);
        const modal = doc.getElementById(STAR_DISPLAY_IDS.modal);
        const frame = doc.getElementById(STAR_DISPLAY_IDS.frame);
        const side = doc.getElementById(STAR_DISPLAY_IDS.side);
        const back = doc.getElementById(STAR_DISPLAY_IDS.back);
        if (!popover || !modal || !frame || !side || !back) return null;
        return { popover, modal, frame, side, back };
    }

    function ensureLayers() {
        let found = lookupLayers();
        if (!found) {
            if (!doc || typeof doc.createElement !== 'function' || !doc.body
                || typeof doc.body.appendChild !== 'function') return null;
            const wrap = doc.createElement('div');
            wrap.id = STAR_ARCHIVE_LAYERS_ID;
            wrap.innerHTML = archiveLayerHtml();
            doc.body.appendChild(wrap);
            state.layerRoot = wrap;
            found = lookupLayers();
        }
        if (!found) return null;
        state.popover = found.popover;
        state.modal = found.modal;
        return found;
    }

    function restoreAfterDisplay() {
        state.displayOpen = false;
        if (!state.popoverOpen || !state.selectedId || !state.active) {
            hidePopover();
            return;
        }
        const entry = findSelectedEntry();
        if (!entry) { dropSelection(); return; }
        const button = findButton(state.selectedId);
        if (!button) { dropSelection(); return; }
        showPopover(entry.card, button);
        try {
            if (typeof button.focus === 'function') button.focus({ preventScroll: true });
        } catch (_) {
            try { button.focus(); } catch (__) { /* ignore */ }
        }
    }

    function ensureDisplay() {
        if (state.display) return state.display;
        const layers = ensureLayers();
        if (!layers || !win) return null;
        try {
            state.display = createStarDisplay({
                modal: layers.modal,
                frame: layers.frame,
                side: layers.side,
                back: layers.back,
                messageTarget: win,
                source: 'role',
                onOpen() {
                    state.displayOpen = true;
                    hidePopover();
                },
                onClose: restoreAfterDisplay,
            });
        } catch (_) {
            state.display = null;
        }
        return state.display;
    }

    function viewportSize() {
        const width = win && Number.isFinite(Number(win.innerWidth)) && Number(win.innerWidth) > 0
            ? Number(win.innerWidth)
            : (doc && doc.documentElement && Number(doc.documentElement.clientWidth)) || 0;
        const height = win && Number.isFinite(Number(win.innerHeight)) && Number(win.innerHeight) > 0
            ? Number(win.innerHeight)
            : (doc && doc.documentElement && Number(doc.documentElement.clientHeight)) || 0;
        return { width, height };
    }

    function columnOf(button) {
        if (!button) return 0;
        let grid = null;
        try { grid = typeof button.closest === 'function' ? button.closest('.' + STAR_ARCHIVE_GRID_CLASS) : null; } catch (_) { grid = null; }
        if (!grid && button.parentElement) grid = button.parentElement;
        const kids = grid && grid.children ? Array.prototype.slice.call(grid.children) : [];
        const index = kids.indexOf(button);
        return index >= 0 ? index % ARCHIVE_COLUMNS : 0;
    }

    function showPopover(card, button) {
        if (!card) return false;
        if (!state.popover) ensureLayers();
        const pop = state.popover;
        if (!pop) return false;
        try {
            pop.innerHTML = archivePopoverHtml(card);
            pop.hidden = false;
            pop.className = 'star-role-pop';
        } catch (_) { return false; }
        const rect = button && typeof button.getBoundingClientRect === 'function'
            ? (button.getBoundingClientRect() || {})
            : {};
        const viewport = viewportSize();
        const column = columnOf(button);
        const first = archivePopoverGeometry({ anchor: rect, viewport, column, popoverHeight: 0 });
        try { pop.style.width = first.width + 'px'; } catch (_) { /* ignore */ }
        let popHeight = 0;
        try {
            popHeight = Number(pop.offsetHeight) || (pop.getBoundingClientRect
                ? Number((pop.getBoundingClientRect() || {}).height) || 0 : 0);
        } catch (_) { popHeight = 0; }
        const geo = archivePopoverGeometry({ anchor: rect, viewport, column, popoverHeight: popHeight });
        try {
            pop.style.left = geo.left + 'px';
            pop.style.top = geo.top + 'px';
        } catch (_) { /* ignore */ }
        try { pop.className = 'star-role-pop ' + (geo.side === 'left' ? 'open-left' : 'open-right'); } catch (_) { /* ignore */ }
        return true;
    }

    function dropSelection() {
        const had = !!state.selectedId || state.popoverOpen;
        state.selectedId = '';
        state.popoverOpen = false;
        hidePopover();
        emitSelection();
        return had;
    }

    function clearSelection() {
        const had = !!state.selectedId || state.popoverOpen || !!(state.display && state.display.isOpen());
        state.selectedId = '';
        state.popoverOpen = false;
        hidePopover();
        if (state.display && state.display.isOpen()) {
            try { state.display.close(); } catch (_) { /* ignore */ }
        }
        emitSelection();
        return had;
    }

    function openDisplay(card, button) {
        if (!card || !card.id) return false;
        const display = ensureDisplay();
        if (!display) return false;
        hidePopover();
        const opened = display.open(card, { source: 'role', opener: button || null });
        if (!opened) {
            showPopover(card, button || findButton(card.id));
            return false;
        }
        state.displayOpen = true;
        state.popoverOpen = true;
        return true;
    }

    function handleCardClick(button) {
        if (!button || typeof button.getAttribute !== 'function') return false;
        const id = button.getAttribute('data-star-id') || '';
        const card = cardById(id);
        if (!card) return false;
        if (state.selectedId === id) return openDisplay(card, button);
        state.selectedId = id;
        state.popoverOpen = true;
        emitSelection();
        showPopover(card, button);
        return true;
    }

    function handleDocumentClick(event) {
        if (!event) return false;
        if (state.display && state.display.isOpen()) return false;
        const target = event.target;
        if (target && typeof target.closest === 'function') {
            try {
                if (target.closest('.star-role-pop')
                    || target.closest('.star-card-btn')
                    || target.closest('.star-modal')) return false;
            } catch (_) { /* ignore */ }
        }
        if (!state.selectedId && !state.popoverOpen) return false;
        return clearSelection();
    }

    function handleKeydown(event) {
        if (!event || event.key !== 'Escape') return false;
        if (state.display && state.display.isOpen()) {
            try { state.display.close(); } catch (_) { /* ignore */ }
            return true;
        }
        if (state.selectedId || state.popoverOpen) return clearSelection();
        return false;
    }

    function handleScroll(event) {
        if (event && event.target && typeof event.target.closest === 'function') {
            try { if (event.target.closest('.star-role-pop')) return false; } catch (_) { /* ignore */ }
        }
        if (state.display && state.display.isOpen()) return false;
        if (!state.selectedId && !state.popoverOpen) return false;
        return clearSelection();
    }

    function handleResize() {
        if (state.display && state.display.isOpen()) return false;
        if (!state.selectedId && !state.popoverOpen) return false;
        return clearSelection();
    }

    function attach(host) {
        if (host) state.host = host;
        if (state.attached) return true;
        if (!doc) return false;
        state.attached = true;
        try { state.styleEl = ensureArchiveStyle(doc); } catch (_) { state.styleEl = null; }
        ensureLayers();
        ensureDisplay();
        if (!listenersBound) {
            listenersBound = true;
            listen(doc, 'click', handleDocumentClick, false);
            listen(doc, 'keydown', handleKeydown, false);
            listen(doc, 'scroll', handleScroll, true);
            listen(win, 'resize', handleResize, false);
        }
        return true;
    }

    /**
     * 渲染前准备：同步当前视图/筛选/页签并校验/清除选中。
     * 返回 paint 应使用的选中 id（空字符串表示无选中）。
     */
    function prepare(context = {}) {
        if (context.host) state.host = context.host;
        const nextView = context.view || null;
        const nextFilter = context.filter == null || context.filter === '' ? '全部' : String(context.filter);
        const nextActive = context.active !== false;
        const prevView = state.view;
        const filterChanged = state.filter !== null && nextFilter !== state.filter;
        const ownerChanged = !!(prevView && nextView
            && prevView.ownerId && nextView.ownerId
            && prevView.ownerId !== nextView.ownerId);
        state.view = nextView;
        state.filter = nextFilter;
        state.active = nextActive;

        if (filterChanged || !nextActive || ownerChanged) {
            state.selectedId = '';
            state.popoverOpen = false;
            hidePopover();
            if (state.display && state.display.isOpen()) {
                try { state.display.close(); } catch (_) { /* ignore */ }
            }
            emitSelection();
        }
        if (state.selectedId && nextActive) {
            const entry = findSelectedEntry();
            if (!entry) {
                state.selectedId = '';
                state.popoverOpen = false;
                hidePopover();
                emitSelection();
            }
        }
        return state.selectedId;
    }

    /** 渲染后同步浮层/展示层（host.innerHTML 已替换为新 DOM）。 */
    function afterPaint() {
        if (!state.active) {
            hidePopover();
            return false;
        }
        if (state.display && state.display.isOpen()) {
            const entry = findSelectedEntry();
            if (entry) {
                state.selectedId = entry.card.id;
                state.popoverOpen = true;
                try { state.display.update(entry.card); } catch (_) { /* ignore */ }
            } else {
                state.popoverOpen = false;
                state.selectedId = '';
                emitSelection();
                try { state.display.close(); } catch (_) { /* ignore */ }
            }
            return true;
        }
        if (!state.selectedId || !state.popoverOpen) {
            hidePopover();
            return false;
        }
        const entry = findSelectedEntry();
        const button = findButton(state.selectedId);
        if (!entry || !button) {
            dropSelection();
            return false;
        }
        showPopover(entry.card, button);
        return true;
    }

    function destroy() {
        while (disposers.length) {
            try { disposers.pop()(); } catch (_) { /* ignore */ }
        }
        listenersBound = false;
        hidePopover();
        if (state.display) {
            try { state.display.destroy(); } catch (_) { /* ignore */ }
        }
        if (state.layerRoot && state.layerRoot.parentNode) {
            try { state.layerRoot.parentNode.removeChild(state.layerRoot); } catch (_) { /* ignore */ }
        } else {
            for (const el of [state.popover, state.modal]) {
                if (el && el.parentNode) {
                    try { el.parentNode.removeChild(el); } catch (_) { /* ignore */ }
                }
            }
        }
        if (state.styleEl && state.styleEl.parentNode) {
            try { state.styleEl.parentNode.removeChild(state.styleEl); } catch (_) { /* ignore */ }
        }
        const host = state.host;
        state.host = null;
        state.view = null;
        state.filter = null;
        state.active = true;
        state.selectedId = '';
        state.popoverOpen = false;
        state.displayOpen = false;
        state.attached = false;
        state.popover = null;
        state.modal = null;
        state.display = null;
        state.layerRoot = null;
        state.styleEl = null;
        if (host) {
            try { updateCardButtons(host, { selectedId: null }); } catch (_) { /* ignore */ }
        }
        return true;
    }

    return {
        attach,
        prepare,
        afterPaint,
        getSelectedId: () => state.selectedId,
        getView: () => state.view,
        handleCardClick,
        clearSelection,
        handleDocumentClick,
        handleKeydown,
        handleScroll,
        handleResize,
        openDisplay,
        destroy,
    };
}

export default {
    ARCHIVE_FILTERS,
    ARCHIVE_COLUMNS,
    ARCHIVE_POPOVER_DEFAULTS,
    STAR_ARCHIVE_STYLE_ID,
    STAR_ARCHIVE_LAYERS_ID,
    STAR_ARCHIVE_POPOVER_ID,
    STAR_ARCHIVE_GRID_CLASS,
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
};
