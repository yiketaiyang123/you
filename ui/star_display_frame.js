/**
 * ui/star_display_frame.js
 * 正式共享星纹的展示层：
 *   - buildStarDisplayDoc(card)   运行时从当前真实卡生成 iframe 文档（不用原参考页/固定六按钮/
 *                                 可飘移文本锚点；卡面与数值链全部转义后写入，脚本内部不嵌入卡数据）
 *   - starDisplayMessage(card)    宿主 → iframe 的稳定 ID 消息 {type:'show-star', id, card, html}
 *   - starDisplayModalHTML()      展示层标记（#starModal/#starFrame/#starSideBody/#starBack 由本模块提供）
 *   - createStarDisplay(options)  宿主侧控制器：open/update/close/handleMessage/handleKeydown/destroy
 *
 * iframe 协议：
 *   宿主 → iframe：{type:'show-star', id, card, html:{star,detail}}  （只接受同 id 的运行时刷新）
 *   iframe → 宿主：{type:'star-ready', id} / {type:'star-close', id}
 *
 * 宿主侧安全约束：
 *   - handleMessage 只接受 event.source === frame.contentWindow 的消息；其他 iframe/扩展伪造的
 *     star-ready / star-close 一律忽略。id 必须非空且等于当前卡 id。
 *   - 展示 iframe 以 sandbox="allow-scripts"（不含 allow-same-origin）隔离脚本环境；
 *     srcdoc 内静态脚本只通过 postMessage('*') 与 parent 通信，不访问 parent/top 的 DOM。
 *   - createStarDisplay.destroy() 移除全部监听并清空引用（含 frame 内容）。
 *
 * 本文件不依赖原参考页 outputs/*，不执行卡片文本，不修改正式页；C/D 只需挂载与调用。
 */
import { runes, mandala } from './battle_runes.js';
import {
    faceHtml,
    detailHtml,
    starCardAriaLabel,
    escapeHtml,
    escapeAttr,
} from './star_card_view.js';
import { STAR_CARD_CSS, STAR_DISPLAY_CSS } from './star_card_style.js';

export const STAR_DISPLAY_IDS = Object.freeze({
    modal: 'starModal',
    frame: 'starFrame',
    side: 'starSideBody',
    back: 'starBack',
});

export const STAR_DISPLAY_MESSAGE_TYPES = Object.freeze({
    show: 'show-star',
    ready: 'star-ready',
    close: 'star-close',
});

/** 展示 iframe 的沙箱策略：允许执行 srcdoc 静态脚本，但不授予同源权限。 */
export const STAR_DISPLAY_FRAME_SANDBOX = 'allow-scripts';

/** 展示 iframe 内的静态消息脚本：不包含任何卡片文本，避免脚本注入。 */
const STAR_DISPLAY_SCRIPT = `(function () {
    'use strict';
    var root = document.getElementById('starDisplayRoot');
    if (!root) return;
    var currentId = root.getAttribute('data-star-id') || '';
    function post(message) {
        try { if (window.parent && window.parent !== window) window.parent.postMessage(message, '*'); } catch (_) {}
    }
    window.addEventListener('message', function (event) {
        if (event.source !== window.parent) return;
        var data = event.data || {};
        if (!data || data.type !== 'show-star') return;
        if (!data.id || data.id !== currentId) return;
        var html = data.html;
        if (!html || typeof html !== 'object') return;
        var stage = root.querySelector('[data-star-stage]');
        var detail = root.querySelector('[data-star-detail]');
        if (stage && typeof html.star === 'string') stage.innerHTML = html.star;
        if (detail && typeof html.detail === 'string') detail.innerHTML = html.detail;
    });
    window.addEventListener('keydown', function (event) {
        if (event && event.key === 'Escape') post({ type: 'star-close', id: currentId });
    });
    post({ type: 'star-ready', id: currentId });
})();`;

/** 可由宿主推送的运行时渲染片段（全部来自已转义的 view 输出）。 */
export function buildStarDisplayParts(card) {
    if (!card || typeof card !== 'object') {
        return {
            star: '<div class="star-display-empty">没有可展示的技能卡。</div>',
            detail: '<div class="detail-empty"><small>星纹数值链</small><p>没有可展示的技能卡。</p></div>',
        };
    }
    let rs = [];
    if (card.elementValid && card.resolved && card.resolved.valid !== false) {
        try { rs = runes(card); } catch (_) { rs = []; }
    }
    const rune = rs[0] && rs[0].color ? rs[0].color : '#f2cf81';
    let mandalaHtml = '';
    if (rs.length) {
        try { mandalaHtml = mandala(rs); } catch (_) { mandalaHtml = ''; }
    }
    const label = `星纹展示：${card.name || '未命名技能'}`;
    const star = `<div class="star-art" style="--rune:${escapeAttr(rune)}">`
        + `<div class="star-mandala" aria-hidden="true">${mandalaHtml}</div>`
        + `<div class="star-stage-card" role="group" aria-label="${escapeAttr(label)}" title="${escapeAttr(starCardAriaLabel(card))}">`
        + faceHtml(card)
        + '</div></div>';
    return { star, detail: detailHtml(card) };
}

/** 运行时根据当前真实卡生成完整展示文档（可放进 iframe.srcdoc）。 */
export function buildStarDisplayDoc(card, options = {}) {
    const safeCard = card && typeof card === 'object' ? card : null;
    const parts = buildStarDisplayParts(safeCard);
    const id = safeCard && safeCard.id ? String(safeCard.id) : '';
    const name = safeCard && safeCard.name ? String(safeCard.name) : '技能';
    const title = escapeHtml(`${name} · 星纹展示`);
    const lang = escapeAttr(options.lang || 'zh-CN');
    return '<!DOCTYPE html><html lang="' + lang + '"><head><meta charset="utf-8">'
        + '<meta name="viewport" content="width=device-width,initial-scale=1">'
        + `<title>${title}</title>`
        + '<style>' + STAR_CARD_CSS + STAR_DISPLAY_CSS + '</style></head>'
        + `<body class="star-display-body"><div id="starDisplayRoot" class="star-display-root" data-star-id="${escapeAttr(id)}">`
        + '<div class="star-display-main">'
        + '<section class="star-display-stage" aria-label="技能星纹"><div class="star-stage-backdrop" aria-hidden="true"></div>'
        + `<div class="star-display-stage-inner" data-star-stage>${parts.star}</div></section>`
        + `<aside class="star-display-detail" data-star-detail aria-label="完整星纹数值链">${parts.detail}</aside>`
        + '</div></div>'
        + `<script>${STAR_DISPLAY_SCRIPT}</script></body></html>`;
}

/** 宿主 → iframe 的运行时消息：稳定 ID + 当前卡模型 + 已转义渲染片段，不按下标定位。 */
export function starDisplayMessage(card) {
    const safeCard = card && typeof card === 'object' ? card : null;
    const id = safeCard && safeCard.id ? String(safeCard.id) : '';
    return {
        type: STAR_DISPLAY_MESSAGE_TYPES.show,
        id,
        card: safeCard,
        html: buildStarDisplayParts(safeCard),
    };
}

export function backLabelForSource(source) {
    const key = String(source || '').trim();
    if (key === 'battle' || key === 'btl' || key === '交战') return '← 返回交战';
    if (key === 'role' || key === 'archive' || key === '档案') return '← 返回角色档案';
    if (key === 'char' || key === 'character' || key === '角色') return '← 返回角色';
    return '← 返回';
}

/** 宿主侧展示层标记；C/D 挂载一次，不自行重建内部结构。 */
export function starDisplayModalHTML(options = {}) {
    const ids = Object.assign({}, STAR_DISPLAY_IDS, options.ids || {});
    const backLabel = escapeHtml(options.backLabel || '← 返回交战');
    const kicker = escapeHtml(options.kicker || '星纹展示');
    const kickerSub = escapeHtml(options.kickerSub || '仅展示当前技能');
    const frameTitle = escapeAttr(options.frameTitle || '技能星纹展示');
    return `<div class="star-modal" id="${escapeAttr(ids.modal)}" hidden role="dialog" aria-modal="true" aria-label="星纹展示">`
        + '<div class="star-modal-inner">'
        + `<section class="star-visual"><iframe id="${escapeAttr(ids.frame)}" title="${frameTitle}" sandbox="${escapeAttr(STAR_DISPLAY_FRAME_SANDBOX)}"></iframe></section>`
        + '<aside class="star-side">'
        + `<div class="star-side-top"><button type="button" class="star-back" id="${escapeAttr(ids.back)}">${backLabel}</button>`
        + `<span class="star-kicker">${kicker}<br>${kickerSub}</span></div>`
        + `<div class="star-side-body" id="${escapeAttr(ids.side)}"></div>`
        + '<div class="star-side-foot">内圈 · 元素章纹　　/　　外圈 · 效果词条功能章纹</div>'
        + '</aside></div></div>';
}

/**
 * 宿主侧控制器。
 * options: { modal, frame, side?, back?, source?, onOpen?, onClose?, keyTarget?, messageTarget? }
 * 用法：
 *   const display = createStarDisplay({ modal, frame, side, back, messageTarget: window, keyTarget: document });
 *   display.open(card, { source: 'battle', opener: clickedButton });
 */
export function createStarDisplay(options = {}) {
    const modal = options.modal;
    const frame = options.frame;
    if (!modal || !frame) throw new TypeError('createStarDisplay 需要 modal 与 frame 元素');
    const side = options.side || null;
    const back = options.back || null;
    const onOpen = typeof options.onOpen === 'function' ? options.onOpen : null;
    const onClose = typeof options.onClose === 'function' ? options.onClose : null;
    const keyTarget = options.keyTarget || null;
    const messageTarget = options.messageTarget || null;

    let currentCard = null;
    let currentSource = options.source || 'battle';
    let opener = null;
    let frameCardId = '';
    const disposers = [];

    function listen(target, type, handler) {
        if (!target || typeof target.addEventListener !== 'function') return;
        target.addEventListener(type, handler);
        disposers.push(() => {
            try { if (typeof target.removeEventListener === 'function') target.removeEventListener(type, handler); } catch (_) { /* ignore */ }
        });
    }

    function post(message) {
        try {
            const win = frame.contentWindow;
            if (win && typeof win.postMessage === 'function') win.postMessage(message, '*');
        } catch (_) { /* 下一帧 ready 会重发 */ }
    }

    function isOpen() {
        return !!currentCard && !modal.hidden;
    }

    function renderSide(card) {
        if (!side) return;
        side.innerHTML = detailHtml(card);
        try { side.scrollTop = 0; } catch (_) { /* ignore */ }
    }

    function open(card, opts = {}) {
        if (!card || typeof card !== 'object' || !card.id) return false;
        currentCard = card;
        if (opts.source) currentSource = opts.source;
        if (opts.opener !== undefined) opener = opts.opener;
        modal.hidden = false;
        if (back) back.textContent = backLabelForSource(currentSource);
        renderSide(card);
        if (frameCardId !== card.id) {
            frameCardId = card.id;
            frame.srcdoc = buildStarDisplayDoc(card);
        } else {
            post(starDisplayMessage(card));
        }
        try { if (back && typeof back.focus === 'function') back.focus(); } catch (_) { /* ignore */ }
        if (onOpen) onOpen(card, { source: currentSource });
        return true;
    }

    function update(card) {
        if (!currentCard || !card || !isOpen()) return false;
        return open(card, { source: currentSource });
    }

    function close() {
        if (!isOpen()) return false;
        const closedCard = currentCard;
        modal.hidden = true;
        currentCard = null;
        try { if (opener && typeof opener.focus === 'function') opener.focus(); } catch (_) { /* ignore */ }
        if (onClose) onClose(closedCard, { source: currentSource });
        return true;
    }

    function isFrameSource(event) {
        if (!event || typeof event !== 'object') return false;
        const sourceWindow = frame && frame.contentWindow;
        if (!sourceWindow) return false;
        return event.source === sourceWindow;
    }

    function handleMessage(event) {
        // 只接受来自当前展示 iframe 的消息；其他 iframe/扩展伪造的 ready/close 一律忽略。
        if (!isFrameSource(event)) return false;
        const data = event && event.data && typeof event.data === 'object' ? event.data : null;
        if (!data) return false;
        if (data.type === STAR_DISPLAY_MESSAGE_TYPES.ready) {
            if (!currentCard) return false;
            if (!data.id || data.id !== currentCard.id) return false;
            post(starDisplayMessage(currentCard));
            return true;
        }
        if (data.type === STAR_DISPLAY_MESSAGE_TYPES.close) {
            if (!currentCard) return false;
            if (!data.id || data.id !== currentCard.id) return false;
            return close();
        }
        return false;
    }

    function handleKeydown(event) {
        if (!event || event.key !== 'Escape') return false;
        return close();
    }

    listen(frame, 'load', () => {
        if (currentCard) post(starDisplayMessage(currentCard));
    });
    listen(back, 'click', () => close());
    listen(modal, 'click', (event) => {
        if (event && event.target === modal) close();
    });
    listen(messageTarget, 'message', handleMessage);
    listen(keyTarget, 'keydown', handleKeydown);

    function destroy() {
        while (disposers.length) {
            try { disposers.pop()(); } catch (_) { /* ignore */ }
        }
        currentCard = null;
        opener = null;
        frameCardId = '';
        try { if (frame && 'srcdoc' in frame) frame.srcdoc = ''; } catch (_) { /* ignore */ }
    }

    return {
        open,
        update,
        close,
        destroy,
        isOpen,
        handleMessage,
        handleKeydown,
        getCard: () => currentCard,
        getSource: () => currentSource,
        buildDisplayDoc: buildStarDisplayDoc,
    };
}

export default {
    buildStarDisplayDoc,
    buildStarDisplayParts,
    starDisplayMessage,
    starDisplayModalHTML,
    createStarDisplay,
    backLabelForSource,
    STAR_DISPLAY_IDS,
    STAR_DISPLAY_MESSAGE_TYPES,
    STAR_DISPLAY_FRAME_SANDBOX,
    STAR_DISPLAY_CSS,
};
