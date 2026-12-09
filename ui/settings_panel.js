/**
 * ui/settings_panel.js — 兼容入口（v1.2.0 薄封装）
 * ============================================================================
 * v1.0.x / v1.1.0 的扁平表单已退役。设置页、地图页、引导页、聊天框旁入口
 * 现在统一由 ui/shell.js 挂载（内部委托 settings_view.js / map_page.js /
 * onboarding.js）。保留本文件与导出名，是为了不破坏 index.js 的既有接线、
 * 以及 tools/verify.py 对入口契约的静态检查。
 *
 * 命名空间 wx-* 与旧 .woa-* 组件隔离；旧尾框 / 全局 toast 不受影响。
 */
import {
    mountShell, teardownShell, openPanel, closePanel, switchTab,
    isPanelOpen, refreshAll, openModal, confirmBox, showText,
    gotoSettingsGroup, esc,
} from './shell.js';

let deps = null;

export async function mountSettingsPanel(d) {
    deps = d;
    return mountShell(d);
}

/** 状态提示：挂载后走入口的全局 toast；未挂载时降级到 console（不再是空引用）。 */
export function setStatus(msg, type = 'info') {
    try {
        if (deps?.toast) { deps.toast(msg, type); return; }
    } catch (_) { /* noop */ }
    console.info('[WOA][ui]', msg);
}

export {
    teardownShell, openPanel, closePanel, switchTab, isPanelOpen,
    refreshAll, openModal, confirmBox, showText, gotoSettingsGroup, esc,
};

export default { mountSettingsPanel, setStatus, teardownShell };
