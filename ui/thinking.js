/**
 * ui/thinking.js — 酒馆顶部「思考中」提示（引用计数，并行任务共用）
 * ============================================================================
 * 参考 ananke / st-chatu8 / ST-MyriadKnots 的成熟做法：固定在视口顶部居中的
 * 胶囊条 + 旋转指示，发送给插件 AI 前 show，返回 / 失败后 hide（try/finally）。
 * 用引用计数避免基础任务与地图任务并行时闪烁或提前消失。
 *
 * 与宿主解耦：自带内联样式，不依赖 style.css 是否已加载，也不依赖 toastr
 * （toastr 会自动消失，不适合表示「持续等待」状态）。
 * 不使用私有/新 API，兼容 Android 旧 WebView。
 */

import { orbBegin, orbEnd, orbReset } from './orb.js';

let thinkingCount = 0;
let el = null;

const TASK_LABEL = {
    daily: '世界助手正在思考中…',
    map: '世界助手正在绘制地图…',
    filter: '世界助手正在分析世界书…',
    scan: '世界助手正在识别规则条目…',
};

/** 悬浮球上的短文案（v2.23）。 */
const ORB_LABEL = {
    daily: '基础任务进行中…',
    map: '地图任务进行中…',
    filter: '分析世界书…',
    scan: '识别规则条目…',
};

function ensureEl() {
    if (el && document.body.contains(el)) return el;
    el = document.createElement('div');
    el.className = 'woa-thinking';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    // 内联样式：即使扩展 CSS 未加载也能显示，且不被宿主主题覆盖。
    el.style.cssText = [
        'position:fixed', 'top:12px', 'left:50%', 'transform:translateX(-50%)',
        'z-index:2000001', 'display:flex', 'align-items:center', 'gap:10px',
        'padding:9px 18px', 'border-radius:999px', 'font-size:13px',
        'background:rgba(28,32,44,.95)', 'color:#f3ead6',
        'border:1px solid rgba(196,164,96,.55)',
        'box-shadow:0 6px 22px rgba(0,0,0,.38)',
        'pointer-events:none', 'max-width:88vw', 'white-space:nowrap',
        'overflow:hidden', 'text-overflow:ellipsis',
    ].join(';');
    const spinner = document.createElement('span');
    spinner.className = 'woa-thinking-spin';
    spinner.style.cssText = [
        'width:15px', 'height:15px', 'flex:0 0 auto', 'border-radius:50%',
        'border:2px solid rgba(196,164,96,.3)', 'border-top-color:#c4a460',
        'animation:woa-spin .8s linear infinite',
    ].join(';');
    // 注入一次性 keyframes（幂等）
    if (!document.getElementById('woa-thinking-style')) {
        const st = document.createElement('style');
        st.id = 'woa-thinking-style';
        st.textContent = '@keyframes woa-spin{to{transform:rotate(360deg)}}';
        document.head.appendChild(st);
    }
    const label = document.createElement('span');
    label.className = 'woa-thinking-label';
    el.appendChild(spinner);
    el.appendChild(label);
    document.body.appendChild(el);
    return el;
}

/**
 * 显示提示；同一时刻多次调用只保留一条，文案取最近一次。
 * @param {string} task daily | map | filter | scan，或自定义文案
 */
export function showThinking(task = 'daily') {
    try {
        const node = ensureEl();
        node.querySelector('.woa-thinking-label').textContent =
            TASK_LABEL[task] || String(task);
        thinkingCount += 1;
        // 悬浮球与顶部提示共用同一套引用计数：任务期间转圈，跑完停
        orbBegin(ORB_LABEL[task] || String(task));
    } catch (e) {
        console.warn('[WOA][thinking] 显示失败', e);
    }
}

/** 与 showThinking 成对调用（务必放在 finally）；计数归零才移除。 */
export function hideThinking() {
    thinkingCount = Math.max(0, thinkingCount - 1);
    orbEnd();
    if (thinkingCount === 0 && el) {
        try { if (el.parentNode) el.parentNode.removeChild(el); } catch (_) { /* noop */ }
        el = null;
    }
}

/** 插件卸载 / 停用兜底：强制清空。 */
export function clearThinking() {
    thinkingCount = 0;
    orbReset();
    if (el) {
        try { if (el.parentNode) el.parentNode.removeChild(el); } catch (_) { /* noop */ }
        el = null;
    }
}

export default { showThinking, hideThinking, clearThinking };
