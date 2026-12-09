/**
 * ui/tail_and_minimap.js — 楼层动态尾框、路牌交互、地图页工作台刷新入口
 * ============================================================================
 * 全部数据来自 state_machine.getViewModel()（防剧透视图），本文件不直接读原始地图。
 *  - 开放场景（v6.0）：地名 + 天气气温 + 氛围描写；路牌来自地点档案（附近地点，带方向）。
 *  - 未解锁隐藏通路 / 隐藏节点：完全不渲染。
 *  - 小地图自 v1.2.0 起并入「地图页工作台」（ui/map_page.js），本文件只负责把
 *    管线的 refreshMinimap() 转发给工作台，不再弹独立窗口。
 *
 * 兼容性：
 *  - 不依赖 CodeMirror / 编辑器内部元素（TT 把编辑器移入 Shadow DOM）。
 *  - 尾框用 MutationObserver 保底重挂（swipe / 切聊天 / TT 聊天虚拟化）。
 *  - 事件用 document 级委托，避免重复绑定。
 *  - 动态文本一律 esc() 转义，防止 AI 输出里的 HTML 注入。
 */

import { getLastCharacterMessageElement, sendUserMessage } from '../core/st_adapter.js';
import { loadMap } from '../core/storage_manager.js';
import { normalizeState, getViewModel, placeNameOf } from '../core/state_machine.js';

let deps = null;

function esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function toast(msg, type = 'info') { deps?.toast?.(msg, type); }

export function initTailAndMinimap(d) {
    deps = d;
    document.addEventListener('click', onGlobalClick);
}

// ---------------------------------------------------------------------------
// 尾框
// ---------------------------------------------------------------------------

function buildTailHtml(vm) {
    const signs = Array.isArray(vm.signs) ? vm.signs : [];
    const signHtml = signs.length
        ? signs.map(s => {
            const cls = s.kind === 'exit' ? 'woa-sign-exit' : (s.kind === 'facility' ? 'woa-sign-map' : '');
            return `<button type="button" class="woa-sign ${cls}" data-woa-kind="${esc(s.kind)}" data-woa-target="${esc(s.target ?? '')}" data-woa-text="${esc(s.text)}" title="${esc(s.text)}">${esc(s.label)}</button>`;
        }).join('')
        : '<span class="woa-tail-meta">暂无可前往的路牌</span>';

    let head;
    if (vm.scene_mode === 'OPEN') {
        const os = vm.open_state ?? {};
        const name = placeNameOf(vm.full_coordinate) || '尚未定位';
        head =
            `<span class="woa-tail-icon">📍</span>` +
            `<span class="woa-tail-place">${esc(name)}</span>` +
            `<span class="woa-badge woa-badge-mode">开放区域</span>` +
            `<span class="woa-tail-meta">${esc(os.weather_and_temp ?? '')}</span>`;
        return {
            head,
            summary: esc(os.atmosphere ?? ''),
            signs: signHtml,
            foot: '',
        };
    }
    const cur = (vm.nodes ?? []).filter(n => n.node_id === vm.current_node_id)[0];
    const alertCls = vm.alert_level === '全面戒备合围' ? 'woa-badge-danger'
        : (vm.alert_level === '局部骚动' ? 'woa-badge-alert' : '');
    head =
        `<span class="woa-tail-icon">🗺</span>` +
        `<span class="woa-tail-place">${esc(vm.facility_name || '封闭场所')}</span>` +
        `<span class="woa-badge ${alertCls}">${esc(vm.alert_level)}</span>` +
        `<span class="woa-tail-meta">当前：${esc(cur?.name ?? vm.current_node_id ?? '未知')}</span>`;
    return {
        head,
        summary: '',
        signs: signHtml,
        foot: '<button type="button" class="woa-btn woa-btn-map" data-woa-action="minimap">查看小地图</button>',
    };
}

/** 在最后一条 AI 消息底部挂载（或刷新）尾框。 */
export async function renderTail() {
    if (!deps) return;
    try {
        const state = normalizeState(await deps.getState());
        const map = state.scene_mode === 'CLOSED' && state.current_map_key
            ? await loadMap(state.current_map_key)
            : null;
        const vm = getViewModel(state, map);
        const host = getLastCharacterMessageElement();
        if (!host) return;

        // 不用 :scope（旧 WebView 支持不一），直接遍历子节点移除旧尾框
        for (const child of Array.from(host.children)) {
            if (child.classList && child.classList.contains('woa-tail')) child.remove();
        }
        const parts = buildTailHtml(vm);
        const el = document.createElement('div');
        el.className = 'woa-root woa-tail';
        el.innerHTML =
            '<div class="woa-tail-head">' + parts.head + '</div>' +
            (parts.summary ? '<div class="woa-tail-summary">' + parts.summary + '</div>' : '') +
            '<div class="woa-signs">' + parts.signs + '</div>' +
            (parts.foot ? '<div class="woa-tail-foot">' + parts.foot + '</div>' : '');
        host.appendChild(el);
    } catch (e) {
        console.warn('[WOA][ui] 尾框渲染失败', e);
    }
}

// ---------------------------------------------------------------------------
// 小地图 → 地图页工作台（v1.2.0）
// ---------------------------------------------------------------------------

/**
 * 地图数据变化后刷新「地图页工作台」。
 * v1.2.0 起小地图不再是独立弹窗，而是右侧面板「地图」页的封闭态视图，与开放态轮番替换。
 * @param {boolean} force 进入 / 命中存档时为 true：立即在地图页呈现封闭地图
 *   （v4.0「封闭地图输出后 / 命中 0 API 后立即渲染到小地图界面」）；
 *   面板未打开时自动打开并切到地图页，代替旧弹窗的「立即呈现」。
 * 面板未打开且 force=false 时只静默刷新缓存，不打扰玩家。
 */
export async function refreshMinimap(force = false) {
    if (!deps?.refreshWorkbench) return;
    try { await deps.refreshWorkbench(!!force); } catch (e) {
        console.warn('[WOA][ui] 地图页刷新失败', e);
    }
}

// ---------------------------------------------------------------------------
// 交互
// ---------------------------------------------------------------------------

function onGlobalClick(e) {
    const sign = e.target?.closest?.('.woa-sign');
    if (sign) {
        const kind = sign.getAttribute('data-woa-kind');
        if (kind === 'exit') {
            deps?.leave?.();
            return;
        }
        const text = sign.getAttribute('data-woa-text') || '';
        if (text) {
            const ok = sendUserMessage(text);
            if (!ok) toast('未找到输入框，请手动发送：' + text, 'warn');
        }
        return;
    }
    if (e.target?.closest?.('[data-woa-action="minimap"]')) {
        deps?.openWorkbench?.();
    }
}

export default {
    initTailAndMinimap,
    renderTail,
    refreshMinimap,
};
