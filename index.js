/**
 * index.js — 世界优化助手 · 生命周期入口（唯一的 ESM 入口）
 * ============================================================================
 * manifest.json 的 js 字段只指向本文件；其余模块通过 ESM 相对导入加载。
 * （TT 的 manifest.js/css 显式只接受 string 或单元素 string[]，且 JS 作为
 *   <script type="module"> 注入，因此必须单入口 + 相对导入。）
 *
 * 启动顺序：
 *   等宿主就绪 -> 探测能力 -> 初始化存储 -> 恢复设置
 *   -> 注册渲染钩子（隐藏 MAP_SIGNAL 注释）
 *   -> 注入 globalThis.woaGenerateInterceptor 并安装事件管线
 *   -> 挂载设置面板 / 尾框 / 小地图交互
 *
 * 【零静态宿主依赖】所有宿主 API 都由 core/st_adapter.js 运行时探测，
 * 因此同一份代码可在官方 SillyTavern 1.18+/1.19+ 与 TauriTavern(含 Android) 运行。
 */

import {
    waitForHostReady,
    getHost,
    installSignalCommentHook,
    EVENT_TYPES,
} from './core/st_adapter.js';
import * as storage from './core/storage_manager.js';
import { DEFAULT_SETTINGS } from './core/api_client.js';
import { normalizeState } from './core/state_machine.js';
import {
    configurePipeline,
    installPipeline,
    leaveFacilityNow,
} from './core/pipeline_interceptor.js';
import {
    initTailAndMinimap,
    renderTail,
    refreshMinimap,
} from './ui/tail_and_minimap.js';
import { mountSettingsPanel } from './ui/settings_panel.js';

let settings = { ...DEFAULT_SETTINGS };
let stateCache = null;
let currentScope = null;
let toastTimer = null;
let booted = false;

function getCtx() {
    return getHost()?.getContext?.() ?? {};
}

function resolveScope() {
    return storage.chatScope(getCtx());
}

async function getSettings() {
    return settings;
}

async function saveSettings(s) {
    settings = { ...DEFAULT_SETTINGS, ...(s ?? {}) };
    await storage.saveSettings(settings);
}

async function getState() {
    const scope = resolveScope();
    if (scope !== currentScope || !stateCache) {
        stateCache = normalizeState(await storage.loadState(scope));
        currentScope = scope;
    }
    return stateCache;
}

async function saveState(s) {
    const scope = resolveScope();
    currentScope = scope;
    stateCache = normalizeState(s);
    await storage.saveState(scope, stateCache);
}

function invalidateStateCache() {
    stateCache = null;
    currentScope = null;
}

function toast(msg, type = 'info') {
    let el = document.querySelector('.woa-toast');
    if (!el) {
        el = document.createElement('div');
        document.body.appendChild(el);
    }
    el.className = 'woa-root woa-toast' +
        (type === 'err' ? ' woa-toast-err' : (type === 'ok' ? ' woa-toast-ok' : ''));
    el.textContent = String(msg);
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        if (el.parentNode) el.parentNode.removeChild(el);
        toastTimer = null;
    }, 4500);
}

const deps = {
    getSettings,
    saveSettings,
    getState,
    saveState,
    getCtx,
    invalidateStateCache,
    toast,
    renderTail,
    refreshMinimap,
    leave: leaveFacilityNow,
};

async function boot() {
    if (booted) return;
    booted = true;
    try {
        const host = await waitForHostReady();
        await storage.initStorage();

        const saved = await storage.loadSettings();
        settings = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };

        // 视觉层剥离 MAP_SIGNAL 注释（聊天文件里保留，按用户确认的零污染边界）
        await installSignalCommentHook();

        configurePipeline(deps);
        installPipeline(host.bus, host.eventTypes ?? EVENT_TYPES);
        initTailAndMinimap(deps);
        await mountSettingsPanel(deps);
        renderTail();

        // 供控制台排查：WOA.diag()
        globalThis.WOA = {
            version: '1.0.0',
            diag: () => ({
                host: {
                    isTT: host.isTT,
                    version: host.version,
                    isAndroid: host.isAndroid,
                    capabilities: host.capabilities,
                },
                storage: storage.getBackendInfo(),
                settings: { ...settings, apiKey: settings.apiKey ? '***' : '' },
                scope: resolveScope(),
            }),
            getState,
            saveState,
            toast,
        };

        toast('世界优化助手已加载 · ' + (host.isTT ? 'TauriTavern' : 'SillyTavern') + ' ' + host.version, 'ok');
        console.info('[WOA] 启动完成，控制台可执行 WOA.diag() 查看诊断');
    } catch (e) {
        console.error('[WOA] 启动失败', e);
        toast('世界优化助手启动失败：' + String(e?.message ?? e), 'err');
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
    boot();
}

export default { boot, deps };
