/**
 * core/rollback.js — 删除 / 编辑 / 回退楼层后的数据回滚（酒馆插件必备）
 * ============================================================================
 * 参考 ananke 的成熟实现，按「楼层数」维护状态快照：
 *
 *  1) 每轮生成结束 / 建图渲染后，把 (chatLen, state, 当前地图) 存进快照表；
 *     同一 chatLen 覆盖，最多保留 MAX_SNAPSHOTS 层（防止 localStorage 撑爆）。
 *  2) 监听 MESSAGE_DELETED / MESSAGE_EDITED / MESSAGE_SWIPED / MORE_MESSAGES_LOADED
 *     触发一次 debounce 检查；
 *  3) 兜底用 MutationObserver 观察 #chat 楼层数变化：变短即检查，
 *     不依赖具体事件名（TT 安卓事件可能缺失或被虚拟化重绘干扰）；
 *  4) checkRollback：chat 变短时恢复到「chatLen ≤ 当前长度」的最近一份快照，
 *     同时恢复插件状态与当前封闭地图进度，清掉失效的导演指令，刷新 UI。
 *
 * 为什么必须做：玩家删掉最近几层重新选择行动时，插件若仍保留按被删楼层推进的
 * 场景 / 房间 / 战利品状态，就会与正文脱节。这是「数据与聊天楼层对齐」的硬要求。
 *
 * 快照存在 chatScope 下独立的 'snapshots' 键，不会被 checkRollback 自己覆盖。
 * 不使用 structuredClone / Array.at（Android 旧 WebView 缺失）。
 */

import {
    getChatLength, clearPrompt,
} from './st_adapter.js';
import { read, write, chatScope, loadMap, saveMap } from './storage_manager.js';

const MAX_SNAPSHOTS = 12;
const DEBOUNCE_MS = 260;
const SNAP_KEY = 'snapshots';

let deps = null;
let observer = null;
let timer = null;
let lastLen = 0;
let enabled = false;

function toast(msg, type = 'info') {
    try { deps?.toast?.(msg, type); } catch (_) { /* noop */ }
}

function clone(v) {
    try { return JSON.parse(JSON.stringify(v)); } catch (_) { return v; }
}

function scope() {
    return chatScope(deps?.getCtx?.() ?? {});
}

async function readHistory() {
    const h = await read(scope(), SNAP_KEY, []);
    return Array.isArray(h) ? h : [];
}

/**
 * 记录一份快照（在状态稳定后调用）。
 * @param {object} state 当前插件状态
 * @param {object|null} map 当前工作台封闭地图（可选；不传则按 state.current_map_key 读取）
 */
export async function captureSnapshot(state, map) {
    if (!deps || !state) return;
    try {
        const len = getChatLength();
        if (!len) return;
        let m = map;
        if (m === undefined) {
            m = state.current_map_key ? await loadMap(state.current_map_key) : null;
        }
        const entry = {
            chatLen: len,
            state: clone(state),
            mapKey: state.current_map_key ?? null,
            map: m ? clone(m) : null,
            at: new Date().toISOString(),
        };
        const hist = await readHistory();
        const idx = hist.findIndex(h => h.chatLen === len);
        if (idx >= 0) hist[idx] = entry; else hist.push(entry);
        hist.sort((a, b) => a.chatLen - b.chatLen);
        while (hist.length > MAX_SNAPSHOTS) hist.shift();
        await write(scope(), SNAP_KEY, hist);
        lastLen = len;
    } catch (e) {
        console.warn('[WOA][rollback] 快照写入失败', e);
    }
}

/** 恢复：state + 地图进度 + 清失效注入 + 刷新 UI。 */
async function restore(target) {
    const state = clone(target.state);
    await deps.saveState(state);
    if (target.mapKey && target.map) {
        await saveMap(target.mapKey, clone(target.map));
    }
    // 回滚后本轮导演指令已失效（对应楼层被删），桥接协议是静态常驻，无需改动。
    try { await clearPrompt('WOA_DIRECTOR'); } catch (_) { /* noop */ }
    deps.renderTail?.();
    deps.refreshMinimap?.();
    toast(`已随楼层回退，恢复到第 ${target.chatLen} 层时的场景状态`, 'ok');
    console.info('[WOA][rollback] 回退至 chatLen=' + target.chatLen);
}

/** 检测是否需要回滚：仅当 chat 变短时恢复，未变短只更新基准。 */
async function checkRollback() {
    if (!deps) return;
    const len = getChatLength();
    if (!len) return;
    if (len >= lastLen) { lastLen = len; return; }   // 没变短（含切聊天后的新一轮），不回滚
    const hist = await readHistory();
    if (!hist.length) { lastLen = len; return; }
    const candidates = hist.filter(h => h.chatLen <= len);
    if (!candidates.length) { lastLen = len; return; }
    candidates.sort((a, b) => b.chatLen - a.chatLen);   // 取 ≤ 当前长度的最近一份
    await restore(candidates[0]);
    lastLen = len;
}

function scheduleRollback() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; checkRollback().catch(e => console.warn('[WOA][rollback]', e)); }, DEBOUNCE_MS);
}

function installChatObserver() {
    if (observer || typeof MutationObserver === 'undefined') return;
    const attach = () => {
        const chat = document.getElementById('chat');
        if (!chat) return false;
        observer = new MutationObserver(() => {
            const len = getChatLength();
            if (len < lastLen) scheduleRollback();
            else lastLen = len;
        });
        observer.observe(chat, { childList: true, subtree: false });
        return true;
    };
    if (!attach()) {
        let tries = 0;
        const iv = setInterval(() => {
            if (attach() || ++tries > 20) clearInterval(iv);
        }, 500);
    }
}

/**
 * 安装回滚监听。
 * @param {object} bus        事件总线
 * @param {object} eventTypes 事件名表（含 MESSAGE_DELETED 等，核心层已补齐）
 * @param {object} d          deps：getCtx / getState / saveState / toast / renderTail / refreshMinimap
 */
export function installRollback(bus, eventTypes, d) {
    deps = d;
    if (enabled) return;
    enabled = true;
    lastLen = getChatLength();
    const ET = eventTypes ?? {};
    const offs = [];
    const on = (name, fn) => { if (name && typeof bus?.on === 'function') offs.push(bus.on(name, fn)); };

    // 删除 / 编辑 / swipe / 加载更多：都可能改变楼层数，触发一次延迟检查。
    on(ET.MESSAGE_DELETED, scheduleRollback);
    on(ET.MESSAGE_EDITED, scheduleRollback);
    on(ET.MESSAGE_SWIPED, scheduleRollback);
    on(ET.MESSAGE_SWIPE_DELETED, scheduleRollback);
    on(ET.MORE_MESSAGES_LOADED, scheduleRollback);
    // 每轮生成结束 / 收到 AI 消息后记录快照。
    on(ET.GENERATION_ENDED, async () => {
        try { await captureSnapshot(await deps.getState()); } catch (_) { /* noop */ }
    });
    on(ET.MESSAGE_RECEIVED, async () => {
        try { await captureSnapshot(await deps.getState()); } catch (_) { /* noop */ }
    });
    // 切换聊天：只重置基准，绝不把新聊天的长度当成旧聊天的「变短」。
    on(ET.CHAT_CHANGED, () => {
        lastLen = getChatLength();
        if (timer) { clearTimeout(timer); timer = null; }
    });

    installChatObserver();
    console.info('[WOA] 楼层回滚监听已安装（事件 + MutationObserver 双保险）');
}

export function teardownRollback() {
    if (observer) { observer.disconnect(); observer = null; }
    if (timer) { clearTimeout(timer); timer = null; }
    enabled = false;
}

export default { installRollback, captureSnapshot, teardownRollback };
