/**
 * core/craft_bridge.js — 生产制作协议 · 遗留条目清理（2026-12-17 起不再注入）
 * ============================================================================
 * 背景：旧版把《生产制作协议》作为常驻世界书条目注入给正文 AI，让它按
 * 「准备 → 检定 → 结算」自己算一遍制作。但这套流程**本来就是插件本地工坊在算**，
 * 让正文 AI 再算一次等于双份账、两套口径。
 *
 * 用户 2026-12-17 定：完全停止注入。材料 / 半成品 / 生产技能的**写法**已并入
 * 《物品技能生成协议》§10.5（由 item_bridge 注入）；工坊的减耗 / 降 DC / 省时等加成
 * 继续按 `docs/生产制作协议.md` 的职业、设施与生产加成表结算（插件本地，不注入）。
 *
 * 本模块现在只做一件事：**把玩家世界书里已经存在的那条旧条目摘掉**，
 * 并清掉可能残留的扩展提示位。不摘的话，正文 AI 会一直读到过时协议。
 *
 * 保留导出名（injectCraftBridge / keepCraftBridge / isCraftBridgeEnabled / …）
 * 是为了让旧调用点与设置页不炸；注入类接口一律变成「确保已摘除」。
 */
import {
    getActiveWorldbookName, worldInfoGet, worldInfoSave, clearPrompt, WOA_CRAFT_PROMPT_KEY,
} from './st_adapter.js';

export const CRAFT_BRIDGE_NAME = '【WOA】生产制作 · 协议';
const LEGACY_NAMES = ['[WOA] 生产制作 · 协议'];
const PROMPT_KEY = WOA_CRAFT_PROMPT_KEY;

let lastEffective = 'off';
let lastWrittenName = null;
let lastError = '';

/** 切换聊天 / 角色时清空缓存（由 bridge_entry.invalidateBridgeCache 调用）。 */
export function resetCraftBridgeCache() {
    lastEffective = 'off';
    lastWrittenName = null;
    lastError = '';
}

export function isCraftBridgeName(name) {
    const c = String(name == null ? '' : name);
    return c === CRAFT_BRIDGE_NAME || LEGACY_NAMES.includes(c);
}

function isOwn(e) { return !!(e && isCraftBridgeName(e.comment)); }

async function ownEntry() {
    let name = '';
    try { name = getActiveWorldbookName(true) || ''; } catch (_) { name = ''; }
    if (!name) return { name: '', key: null, entry: null, box: null };
    let raw = null;
    try { raw = await worldInfoGet(name); } catch (_) { raw = null; }
    if (!raw) return { name, key: null, entry: null, box: null };
    const box = raw.entries || raw;
    for (const k of Object.keys(box)) {
        if (isOwn(box[k])) return { name, key: k, entry: box[k], box };
    }
    return { name, key: null, entry: null, box };
}

/** 把我们自己那条从世界书摘掉（不碰任何原生条目）。 */
async function removeOwnEntry() {
    try {
        const { name, key, box } = await ownEntry();
        if (!name || !box || key == null) return false;
        const obj = {};
        for (const k of Object.keys(box)) if (k !== key) obj[k] = box[k];
        await worldInfoSave(name, obj);
        return true;
    } catch (_) { return false; }
}

/** 生产协议已停止注入：闸门恒为 false。保留给旧调用点与测试。 */
export function isCraftBridgeEnabled() { return false; }

/** 旧接口：不再注入，只确保已摘除。 */
export async function injectCraftBridge() {
    const removed = await removeOwnEntry();
    try { await clearPrompt(PROMPT_KEY); } catch (_) { /* noop */ }
    lastEffective = 'off';
    lastWrittenName = null;
    lastError = '';
    return { ok: true, mode: 'off', removed, deprecated: true };
}

/** 摘掉遗留的世界书条目 + 清掉残留提示位。 */
export async function removeCraftBridge() {
    const removed = await removeOwnEntry();
    try { await clearPrompt(PROMPT_KEY); } catch (_) { /* noop */ }
    lastEffective = 'off';
    lastWrittenName = null;
    return { ok: true, removed };
}

/**
 * 每轮维护一次（由 bridge_entry.keepBridge 调用）。
 * 现在恒等于「确保已摘除」——每轮都核对一次，条目被玩家手工恢复也能再摘掉。
 */
export async function keepCraftBridge() {
    const removed = await removeCraftBridge();
    return removed.removed ? 'removed' : 'off';
}

export function getCraftBridgeInfo() {
    return {
        name: CRAFT_BRIDGE_NAME,
        effective: 'off',
        worldbook: null,
        lastError,
        hasProtocol: false,
        deprecated: true,
        note: '生产协议已停止注入（2026-12-17）；写法见物品协议 §10.5，结算由插件本地工坊做',
    };
}

export default {
    CRAFT_BRIDGE_NAME, isCraftBridgeName, isCraftBridgeEnabled, injectCraftBridge, removeCraftBridge,
    keepCraftBridge, getCraftBridgeInfo, resetCraftBridgeCache,
};
