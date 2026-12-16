/**
 * ui/orb.js — 悬浮球（v2.23，用户 2026-12-16 要求）
 * ============================================================================
 * 需求：插件运行任务时转圈，完成后停止；点击直接打开插件页面。
 *
 * 设计要点：
 *  - 与 ui/thinking.js 共用同一套引用计数（showThinking / hideThinking 已在
 *    每个插件 AI 调用的 try/finally 里成对调用），所以这里不会漏转、也不会提前停。
 *  - 自带内联样式 + 一次性 keyframes：即使 style.css 没加载也能显示，不吃宿主主题。
 *  - 可拖动（指针事件），位置记在 localStorage；「拖动」与「点击」按位移区分。
 *  - 只用 pointer 事件 + 传统 DOM API，不碰 :scope / CSS.escape / inset 简写，
 *    兼容旧 WebView。
 */

const POS_KEY = 'woa_orb_pos_v1';
const SIZE = 46;

let el = null;
let ringEl = null;
let labelEl = null;
let busyCount = 0;
let lastLabel = '';
let onOpen = null;
let dragging = null;

const SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" ' +
    'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/></svg>';

function ensureStyle() {
    if (document.getElementById('woa-orb-style')) return;
    const st = document.createElement('style');
    st.id = 'woa-orb-style';
    st.textContent =
        '@keyframes woa-orb-spin{to{transform:rotate(360deg)}}' +
        '.woa-orb{position:fixed;z-index:9998;width:' + SIZE + 'px;height:' + SIZE + 'px;' +
        'border-radius:50%;border:1px solid rgba(185,154,94,.65);' +
        'background:radial-gradient(circle at 30% 25%,#232838,#0d101a 70%);' +
        'color:#ffebbe;display:flex;align-items:center;justify-content:center;' +
        'box-shadow:0 6px 20px rgba(0,0,0,.45);cursor:pointer;padding:0;' +
        'touch-action:none;user-select:none;-webkit-user-select:none;}' +
        '.woa-orb-ring{position:absolute;top:-4px;left:-4px;right:-4px;bottom:-4px;' +
        'border-radius:50%;border:2px solid rgba(185,154,94,.18);' +
        'border-top-color:#efcd87;border-right-color:rgba(239,205,135,.55);' +
        'opacity:0;pointer-events:none;}' +
        '.woa-orb.busy .woa-orb-ring{opacity:1;animation:woa-orb-spin .9s linear infinite;}' +
        '.woa-orb-label{position:absolute;right:' + (SIZE + 12) + 'px;top:50%;' +
        'transform:translateY(-50%);white-space:nowrap;font-size:12px;line-height:1;' +
        'padding:6px 10px;border-radius:999px;background:rgba(13,16,26,.92);' +
        'color:#ffebbe;border:1px solid rgba(185,154,94,.45);' +
        'box-shadow:0 4px 14px rgba(0,0,0,.4);pointer-events:none;opacity:0;' +
        'transition:opacity .18s;}' +
        '.woa-orb.busy .woa-orb-label{opacity:1;}';
    document.head.appendChild(st);
}

function readPos() {
    try {
        const raw = globalThis.localStorage?.getItem(POS_KEY);
        if (!raw) return null;
        const p = JSON.parse(raw);
        if (Number.isFinite(p?.x) && Number.isFinite(p?.y)) return p;
    } catch (_) { /* 隐私模式等 */ }
    return null;
}

function writePos(x, y) {
    try { globalThis.localStorage?.setItem(POS_KEY, JSON.stringify({ x, y })); } catch (_) { /* noop */ }
}

function clampPos(x, y) {
    const w = globalThis.innerWidth || 1024;
    const h = globalThis.innerHeight || 768;
    return {
        x: Math.max(6, Math.min(w - SIZE - 6, x)),
        y: Math.max(6, Math.min(h - SIZE - 6, y)),
    };
}

function place(x, y) {
    if (!el) return;
    const p = clampPos(x, y);
    el.style.left = p.x + 'px';
    el.style.top = p.y + 'px';
    el.style.right = 'auto';
    el.style.bottom = 'auto';
}

function defaultPos() {
    const w = globalThis.innerWidth || 1024;
    const h = globalThis.innerHeight || 768;
    return { x: w - SIZE - 18, y: Math.max(80, h - SIZE - 150) };
}

function build() {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'woa-orb';
    b.setAttribute('title', '世界优化助手');
    b.setAttribute('aria-label', '打开世界优化助手');
    b.innerHTML = '<span class="woa-orb-ring"></span>' + SVG +
        '<span class="woa-orb-label"></span>';
    ringEl = b.querySelector('.woa-orb-ring');
    labelEl = b.querySelector('.woa-orb-label');

    b.addEventListener('pointerdown', e => {
        dragging = { id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false };
        const r = b.getBoundingClientRect();
        dragging.dx = e.clientX - r.left;
        dragging.dy = e.clientY - r.top;
        try { b.setPointerCapture?.(e.pointerId); } catch (_) { /* noop */ }
    });
    b.addEventListener('pointermove', e => {
        if (!dragging || dragging.id !== e.pointerId) return;
        if (!dragging.moved &&
            (Math.abs(e.clientX - dragging.x0) > 4 || Math.abs(e.clientY - dragging.y0) > 4)) {
            dragging.moved = true;
        }
        if (dragging.moved) place(e.clientX - dragging.dx, e.clientY - dragging.dy);
    });
    const end = e => {
        if (!dragging || dragging.id !== e.pointerId) return;
        const moved = dragging.moved;
        dragging = null;
        try { b.releasePointerCapture?.(e.pointerId); } catch (_) { /* noop */ }
        if (moved) {
            const r = b.getBoundingClientRect();
            writePos(r.left, r.top);
            return;
        }
        // 没拖动 = 点击：直接打开插件页面
        try { onOpen?.(); } catch (err) { console.warn('[WOA][orb] 打开面板失败', err); }
    };
    b.addEventListener('pointerup', end);
    b.addEventListener('pointercancel', () => { dragging = null; });
    // 键盘可达
    b.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            try { onOpen?.(); } catch (err) { console.warn('[WOA][orb] 打开面板失败', err); }
        }
    });
    return b;
}

/** 挂载悬浮球。@param {{onOpen?:Function}} opts 点击时打开插件页面 */
export function mountOrb(opts = {}) {
    onOpen = typeof opts.onOpen === 'function' ? opts.onOpen : onOpen;
    if (el && document.body.contains(el)) return el;
    ensureStyle();
    el = build();
    const p = readPos() || defaultPos();
    place(p.x, p.y);
    document.body.appendChild(el);
    if (!globalThis.__woaOrbResize) {
        globalThis.__woaOrbResize = () => {
            if (!el) return;
            const r = el.getBoundingClientRect();
            place(r.left, r.top);
        };
        globalThis.addEventListener?.('resize', globalThis.__woaOrbResize);
    }
    return el;
}

export function teardownOrb() {
    if (globalThis.__woaOrbResize) {
        try { globalThis.removeEventListener?.('resize', globalThis.__woaOrbResize); } catch (_) { /* noop */ }
        globalThis.__woaOrbResize = null;
    }
    if (el?.parentNode) {
        try { el.parentNode.removeChild(el); } catch (_) { /* noop */ }
    }
    el = ringEl = labelEl = null;
    busyCount = 0;
    lastLabel = '';
    dragging = null;
}

function paint() {
    if (!el) return;
    el.classList.toggle('busy', busyCount > 0);
    if (labelEl) labelEl.textContent = busyCount > 0 ? (lastLabel || '插件任务进行中…') : '';
    el.setAttribute('aria-busy', busyCount > 0 ? 'true' : 'false');
}

/** 任务开始（引用计数 +1）。label 是给玩家看的一句话。 */
export function orbBegin(label) {
    busyCount += 1;
    if (label) lastLabel = String(label);
    paint();
}

/** 任务结束（引用计数 -1）。计数归零才停转。 */
export function orbEnd() {
    busyCount = Math.max(0, busyCount - 1);
    if (busyCount === 0) lastLabel = '';
    paint();
}

/** 强制清零（插件卸载 / 停用兜底）。 */
export function orbReset() {
    busyCount = 0;
    lastLabel = '';
    paint();
}

export function getOrbDiag() {
    return { mounted: !!el, busy: busyCount > 0, count: busyCount, label: lastLabel };
}

export default { mountOrb, teardownOrb, orbBegin, orbEnd, orbReset, getOrbDiag };
