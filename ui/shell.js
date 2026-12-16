/**
 * ui/shell.js — v1.2.0 UI 主壳
 * ============================================================================
 * 职责：
 *  - 在「聊天框旁」挂常驻入口（多候选探测；找不到降级悬浮按钮，重绘后自动补挂）；
 *  - 管理右侧抽屉面板 + 2 个常驻页面（地图 / 设置）+ 引导页；
 *  - 提供通用弹窗 / 二次确认 / 长文本查看，供设置页与地图页复用；
 *  - 命名空间 wx-* 与旧 .woa-* 组件完全隔离。
 *
 * 兼容性：不用 :scope / CSS.escape / Array.at / Object.hasOwn / structuredClone /
 * inset 简写 / :has；动态文本一律 esc()；事件用 document 级委托。
 */
import { renderSettings, refreshSettings, focusGroup } from './settings_view.js';
import { renderMap, refreshMap } from './map_page.js';
import { renderCharacter, refreshCharacter, showCharacterTab, teardownCharacter } from './character_v2.js';
import { renderCraft, refreshCraft, showCraft, teardownCraft } from './craft_page.js';
import { renderReport, refreshReport, teardownReport } from './battle_report_page.js';

let deps = null;
let ctx = null;
let rootEl = null;      // 面板
let backdropEl = null;
let entryEl = null;
let entryObserver = null;
let entryTimer = null;
let mapHost = null;
let setHost = null;
let charHost = null;
let craftHost = null;
let reportHost = null;
let currentTab = 'character';
const TABS = ['character', 'report', 'map', 'craft', 'settings'];
let booted = false;
let hintShown = false;

/** 首次上手提示文案（引导页已于 2026-12-16 移除，只留这一条）。 */
const START_HINT = '世界优化助手已就绪 · 到「设置 › 连接与模型」配置 API 即可开始';

const SVG_LOGO = '<svg viewBox="0 0 24 24" fill="none" stroke="#efcd87" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg>';
const SVG_ENTRY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg>';

export function esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function toast(msg, type = 'info') {
    try { deps?.toast?.(msg, type); } catch (_) { /* noop */ }
}

// ---------------------------------------------------------------------------
// 通用弹窗
// ---------------------------------------------------------------------------

function makeOverlay(innerHtml, onClose) {
    const ov = document.createElement('div');
    ov.className = 'wx-root wx-overlay show';
    ov.innerHTML = '<div class="wx-modal">' + innerHtml + '</div>';
    document.body.appendChild(ov);
    const close = () => {
        if (ov.parentNode) ov.parentNode.removeChild(ov);
        try { onClose?.(); } catch (_) { /* noop */ }
    };
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    return { ov, close };
}

/**
 * 打开通用弹窗。
 * @param {object} o {title, bodyHtml, buttons:[{label, cls, keepOpen, onClick(ov, close)}], onOpen}
 */
export function openModal(o = {}) {
    const buttons = Array.isArray(o.buttons) ? o.buttons : [];
    const btns = buttons.length
        ? '<div class="wx-modal-foot">' + buttons.map((b, i) =>
            `<button type="button" class="wx-btn ${esc(b.cls ?? '')}" data-wx-modal-btn="${i}">${esc(b.label)}</button>`).join('') + '</div>'
        : '';
    const html = '<h3>' + esc(o.title ?? '') + '</h3>' +
        '<div class="wx-modal-body">' + String(o.bodyHtml ?? '') + '</div>' + btns;
    const { ov, close } = makeOverlay(html, o.onClose);
    buttons.forEach((b, i) => {
        const el = ov.querySelector('[data-wx-modal-btn="' + i + '"]');
        if (!el) return;
        el.addEventListener('click', async () => {
            // 先关窗、再干活。
            // 旧实现是「await 完 onClick 才 close()」，而很多确认按钮的 onClick 里
            // 是一次插件 AI 调用（十几秒），表现就是「点了确定没反应，只好再点取消」。
            // 关掉之后再读 ov 仍然有效（节点只是脱离了文档，querySelector 照常工作），
            // 所以接管清单、协议编辑这类需要读输入框的弹窗不受影响。
            // 只有显式 keepOpen 的按钮（如「复制全文」）才留在原地。
            const stay = !!b.keepOpen;
            if (!stay) close();
            try {
                await b.onClick?.(ov, close);
            } catch (e) {
                toast('操作失败：' + String(e?.message ?? e), 'err');
            }
        });
    });
    try { o.onOpen?.(ov, close); } catch (_) { /* noop */ }
    return { ov, close };
}

/** 二次确认；确认后执行 cb。 */
export function confirmBox(text, cb) {
    return openModal({
        title: '请确认',
        bodyHtml: '<p>' + esc(text) + '</p>',
        buttons: [
            { label: '取消', cls: '' },
            { label: '确定', cls: 'primary', onClick: async () => { await cb?.(); } },
        ],
    });
}

/** 长文本查看（收发全文 / 提示词 / 备份）。 */
export function showText(title, text, opt = {}) {
    // v1.5.2：opt.html=true 时 text 是已经转义好的 HTML（收发全文的可读化视图），
    // 复制仍然复制原文（opt.copyText）。默认仍是纯文本，避免误把 HTML 当内容显示。
    const body = opt.html
        ? '<div class="wx-tx-wrap" style="max-height:56vh;overflow:auto">' + String(text ?? '') + '</div>' +
          (opt.note ? '<p class="wx-hintline">' + esc(opt.note) + '</p>' : '')
        : '<div class="wx-code" style="max-height:56vh">' + esc(String(text ?? '') || '（暂无内容）') + '</div>' +
          (opt.note ? '<p class="wx-hintline">' + esc(opt.note) + '</p>' : '');
    const copyValue = opt.copyText !== undefined ? String(opt.copyText ?? '') : String(text ?? '');
    const buttons = [{ label: '关闭', cls: '' }];
    if (opt.copyable !== false) {
        buttons.unshift({
            label: '复制全文', cls: 'ghost', keepOpen: true,
            onClick: async () => {
                try {
                    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(copyValue);
                    toast('已复制到剪贴板', 'ok');
                } catch (_) { toast('请手动长按选择文本复制', 'warn'); }
            },
        });
    }
    return openModal({ title, bodyHtml: body, buttons });
}

// ---------------------------------------------------------------------------
// 入口按钮（聊天框旁）
// ---------------------------------------------------------------------------

const INPUT_SELECTORS = [
    '#send_textarea', '#chat_input', '#message_input', '#user_input',
    'textarea[name="send_textarea"]', '#chat_form textarea',
    '#send_but', '#send_button', '#rightSendForm', '#leftSendForm',
];

function findInputAnchor() {
    for (const sel of INPUT_SELECTORS) {
        let el = null;
        try { el = document.querySelector(sel); } catch (_) { continue; }
        if (el && el.parentNode) return el;
    }
    return null;
}

function buildEntry() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wx-root wx-entry';
    b.setAttribute('title', '打开世界优化助手');
    b.setAttribute('aria-label', '打开世界优化助手');
    b.innerHTML = SVG_ENTRY;
    b.addEventListener('click', e => { e.preventDefault(); openPanel(currentTab); });
    return b;
}

function ensureEntry() {
    if (!deps) return;
    if (entryEl && entryEl.isConnected) return;
    const anchor = findInputAnchor();
    const b = buildEntry();
    if (anchor && anchor.parentNode) {
        b.classList.remove('wx-entry-fallback');
        try { anchor.parentNode.insertBefore(b, anchor); } catch (_) {
            b.classList.add('wx-entry-fallback'); document.body.appendChild(b);
        }
    } else {
        b.classList.add('wx-entry-fallback');
        document.body.appendChild(b);
    }
    entryEl = b;
}

function installEntryObserver() {
    if (entryObserver || typeof MutationObserver === 'undefined') return;
    try {
        entryObserver = new MutationObserver(() => {
            if (entryTimer) clearTimeout(entryTimer);
            entryTimer = setTimeout(() => { entryTimer = null; ensureEntry(); }, 180);
        });
        entryObserver.observe(document.body, { childList: true, subtree: false });
    } catch (_) { entryObserver = null; }
}

// ---------------------------------------------------------------------------
// 面板
// ---------------------------------------------------------------------------

function buildPanel() {
    backdropEl = document.createElement('div');
    backdropEl.className = 'wx-panel-backdrop';
    backdropEl.addEventListener('click', () => closePanel());
    document.body.appendChild(backdropEl);

    rootEl = document.createElement('div');
    rootEl.className = 'wx-root wx-panel';
    const ver = String(deps?.version || '').trim();
    rootEl.innerHTML =
        '<div class="wx-topbar">' +
          '<div class="wx-logo">' + SVG_LOGO + '</div>' +
          '<h1>世界优化助手</h1>' +
          (ver ? '<span class="wx-ver">v' + esc(ver) + '</span>' : '') +
          '<button type="button" class="wx-x" data-wx-act="close" title="关闭">&times;</button>' +
        '</div>' +
        '<div class="wx-tabs">' +
          '<button type="button" class="wx-tab on" data-wx-tab="character">角色</button>' +
          '<button type="button" class="wx-tab" data-wx-tab="report">战报</button>' +
          '<button type="button" class="wx-tab" data-wx-tab="map">地图</button>' +
          '<button type="button" class="wx-tab" data-wx-tab="craft">工坊</button>' +
          '<button type="button" class="wx-tab" data-wx-tab="settings">设置<span class="wx-tabdot"></span></button>' +
        '</div>' +
        '<div class="wx-scroll" id="wx-scroll">' +
          '<div class="wx-view" id="wx-view-character"></div>' +
          '<div class="wx-view" id="wx-view-report" hidden></div>' +
          '<div class="wx-view" id="wx-view-map" hidden></div>' +
          '<div class="wx-view" id="wx-view-craft" hidden></div>' +
          '<div class="wx-view" id="wx-view-settings" hidden></div>' +
        '</div>';
    document.body.appendChild(rootEl);

    charHost = rootEl.querySelector('#wx-view-character');
    reportHost = rootEl.querySelector('#wx-view-report');
    mapHost = rootEl.querySelector('#wx-view-map');
    craftHost = rootEl.querySelector('#wx-view-craft');
    setHost = rootEl.querySelector('#wx-view-settings');

    // 事件委托：tab / 关闭 / 页面内的 data-wx-act 交给各页面自己处理
    rootEl.addEventListener('click', onPanelClick);
}

function onPanelClick(e) {
    const tab = e.target?.closest?.('[data-wx-tab]');
    if (tab) { switchTab(tab.getAttribute('data-wx-tab')); return; }
    if (e.target?.closest?.('[data-wx-act="close"]')) { closePanel(); return; }
}

export function isPanelOpen() { return !!rootEl?.classList.contains('open'); }

export function switchTab(tab) {
    currentTab = TABS.indexOf(tab) >= 0 ? tab : 'character';
    if (!rootEl) return;
    const tabs = rootEl.querySelectorAll('[data-wx-tab]');
    for (const t of tabs) t.classList.toggle('on', t.getAttribute('data-wx-tab') === currentTab);
    if (charHost) charHost.hidden = currentTab !== 'character';
    if (reportHost) reportHost.hidden = currentTab !== 'report';
    if (mapHost) mapHost.hidden = currentTab !== 'map';
    if (craftHost) craftHost.hidden = currentTab !== 'craft';
    if (setHost) setHost.hidden = currentTab !== 'settings';
    const sc = rootEl.querySelector('#wx-scroll');
    if (sc) sc.scrollTop = 0;
    if (currentTab === 'character') refreshCharacter(ctx);
    else if (currentTab === 'report') showReport();
    else if (currentTab === 'map') refreshMap(ctx);
    else if (currentTab === 'craft') showCraft();
    else refreshSettings(ctx);
}

/** 切到战报页：每次进入重画一次，拿到最新的战斗记录。 */
function showReport() {
    if (!reportHost) return;
    try { renderReport(ctx, reportHost); } catch (e) { console.error('[WOA][ui] 战报页刷新失败', e); }
}

export function openPanel(tab) {
    if (tab) currentTab = TABS.indexOf(tab) >= 0 ? tab : currentTab;
    ensureEntry();
    rootEl?.classList.add('open');
    backdropEl?.classList.add('open');
    switchTab(currentTab);
    maybeHintOnce();
}

/** 弹一次上手提示（设置页「查看上手提示」也走这里）。 */
export function showStartHint() {
    toast(START_HINT, 'ok');
}

/** 完全重置后调用：下次打开面板重新弹一次上手提示。 */
export function resetStartHint() {
    hintShown = false;
}

/**
 * 首次打开面板时弹一次提示，弹完把 settings.initialized 置真，之后不再弹。
 * 引导页已移除：不再有勾选模块 / 注入桥接协议的动作，桥接协议改由「启用」总开关驱动
 * （见 index.js），所以这里只需要记账「提示已经给过」。
 */
async function maybeHintOnce() {
    if (hintShown) return;
    hintShown = true;
    let s = null;
    try { s = await deps?.getSettings?.(); } catch (_) { /* noop */ }
    if (s?.initialized) return;
    showStartHint();
    try {
        await deps?.saveSettings?.({ ...s, initialized: true });
    } catch (e) {
        console.warn('[WOA][ui] 上手提示状态保存失败', e);
    }
}

export function closePanel() {
    rootEl?.classList.remove('open');
    backdropEl?.classList.remove('open');
}

/** 供引导页跳转：打开设置页并展开指定分组。 */
export function gotoSettingsGroup(groupId) {
    openPanel('settings');
    if (groupId) setTimeout(() => { try { focusGroup(groupId); } catch (_) { /* noop */ } }, 60);
}

export function refreshAll() {
    // 面板没开就别画：每个 tab 的刷新都会读一遍 stat_data，白烧 CPU。
    if (!rootEl || !rootEl.classList.contains('open')) return;
    if (currentTab === 'character') { try { refreshCharacter(ctx); } catch (_) { /* noop */ } return; }
    if (currentTab === 'report') { try { if (reportHost) refreshReport(ctx, reportHost); } catch (_) { /* noop */ } return; }
    if (currentTab === 'map') { try { refreshMap(ctx); } catch (_) { /* noop */ } return; }
    if (currentTab === 'craft') { try { refreshCraft(ctx); } catch (_) { /* noop */ } return; }
    try { refreshSettings(ctx); } catch (_) { /* noop */ }
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------

export async function mountShell(d) {
    deps = d;
    if (booted) return ctx;
    booted = true;

    ctx = {
        ...d,
        esc,
        toast,
        openModal, confirmBox, showText,
        openPanel, closePanel, switchTab, isPanelOpen,
        gotoSettingsGroup, refreshAll,
        gotoCharacter: (sub) => { openPanel('character'); if (sub) setTimeout(() => { try { showCharacterTab(sub); } catch (_) { /* noop */ } }, 60); },
        showStartHint, resetStartHint,
    };

    buildPanel();
    ensureEntry();
    installEntryObserver();

    try { renderSettings(ctx, setHost); } catch (e) { console.error('[WOA][ui] 设置页渲染失败', e); }
    try { renderMap(ctx, mapHost); } catch (e) { console.error('[WOA][ui] 地图页渲染失败', e); }
    try { renderCharacter(ctx, charHost); } catch (e) { console.error('[WOA][ui] 角色页渲染失败', e); }
    try { renderCraft(ctx, craftHost); } catch (e) { console.error('[WOA][ui] 工坊页渲染失败', e); }
    if (reportHost) {
        try { renderReport(ctx, reportHost); } catch (e) { console.error('[WOA][ui] 战报页渲染失败', e); }
    }
    switchTab(currentTab);
    return ctx;
}

export function teardownShell() {
    try { entryObserver?.disconnect?.(); } catch (_) { /* noop */ }
    entryObserver = null;
    if (entryTimer) { clearTimeout(entryTimer); entryTimer = null; }
    try { teardownCharacter(); } catch (_) { /* noop */ }
    try { teardownCraft(); } catch (_) { /* noop */ }
    for (const el of [entryEl, rootEl, backdropEl]) {
        try { if (el?.parentNode) el.parentNode.removeChild(el); } catch (_) { /* noop */ }
    }
    // 清掉本模块创建的浮层
    try {
        const ovs = document.querySelectorAll('.wx-root.wx-overlay');
        for (const o of ovs) { if (o.parentNode) o.parentNode.removeChild(o); }
    } catch (_) { /* noop */ }
    entryEl = rootEl = backdropEl = null;
    deps = ctx = null;
    hintShown = false;
    mapHost = setHost = charHost = craftHost = reportHost = null;
    try { teardownReport(); } catch (_) { /* noop */ }
    booted = false;
}

export default {
    mountShell, teardownShell, openPanel, closePanel, switchTab,
    isPanelOpen, refreshAll, openModal, confirmBox, showText,
    gotoSettingsGroup, esc,
};
