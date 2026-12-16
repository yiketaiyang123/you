/**
 * core/craft_bridge.js — 生产制作协议 · 常驻条目（静态）
 * ============================================================================
 * 内容来自 `src/protocols.js` 的 CRAFT_PROTOCOL（由 docs/生产制作协议.md 的当前规则摘要生成），
 * 不再依赖插件 AI 编译的词表。
 *
 * 与地图 / 战斗 / 物品协议同一套可插拔规则：
 *   ① 生产模块关掉 → 当场移除条目；
 *   ② 注入方式跟随 bridgeMode；
 *   ③ 删除 / 一键还原 / 完全重置 → 连带摘掉。
 */
import {
    getActiveWorldbookName, worldInfoGet, worldInfoGetDisk, worldInfoSave,
    setPrompt, clearPrompt, WOA_CRAFT_PROMPT_KEY,
} from './st_adapter.js';
import { CRAFT_PROTOCOL } from '../src/protocols.js';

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

function sameText(a, b) {
    const n = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n').trim();
    return n(a) === n(b);
}

/** 生产模块开着 + 玩家已完成冲突条目接管，才允许静态协议生效。 */
function enabled(settings) {
    const m = settings && settings.modules;
    const moduleOn = !(m && m.ITEM_CRAFT === false);
    const takeoverDone = !!(settings && settings.takeoverActive === true);
    return moduleOn && takeoverDone && settings.craftProtocolActive === true;
}

/** 对外暴露闸门，供设置页/测试判断“为什么没注入”。 */
export function isCraftBridgeEnabled(settings) { return enabled(settings); }

/** 静态生产制作协议；当前命定西幻固定四行业。 */
function protocolText() {
    return '以下为《生产制作协议》。任何锻造、炼金、烹饪、裁缝制作都必须遵守；\n'
        + '流程与字段不在协议内，该条目在生产页不可结算。\n\n'
        + String(CRAFT_PROTOCOL).trim();
}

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

function nextUid(box) {
    let max = 0;
    for (const k of Object.keys(box || {})) {
        const e = box[k];
        const n = Number(e && typeof e === 'object' ? e.uid : k);
        if (Number.isFinite(n) && n > max) max = n;
    }
    return Math.floor(max) + 1;
}

/** 写入 / 覆盖协议条目。失败返回原因，由上层回落提示位。 */
export async function injectCraftBridge() {
    const text = protocolText();
    if (!text) { lastError = '生产协议为空'; return { ok: false, reason: lastError }; }
    try {
        const { name, key, entry, box } = await ownEntry();
        if (!name || !box) throw new Error('当前角色没有绑定世界书');
        if (entry?.constant && !entry.disable && sameText(entry.content, text)) {
            await clearPrompt(PROMPT_KEY);
            lastWrittenName = name;
            lastEffective = 'worldbook';
            lastError = '';
            return { ok: true, mode: 'worldbook', name, verified: true };
        }
        const obj = {};
        for (const k of Object.keys(box)) obj[k] = box[k];
        const useKey = key != null ? key : String(Math.max(-1, ...Object.keys(box).filter(k => /^\d+$/.test(k)).map(Number)) + 1);
        obj[useKey] = {
            ...(entry || {}),
            uid: entry && Number.isFinite(Number(entry.uid)) ? Number(entry.uid) : nextUid(box),
            key: ['WOA', '生产', '协议'],
            keysecondary: [],
            comment: CRAFT_BRIDGE_NAME,
            content: text,
            constant: true,
            selective: false,
            disable: false,
            position: 0,
            depth: 0,
            order: 104,
            probability: 100,
            useProbability: false,
        };
        await worldInfoSave(name, obj);
        let ok = false;
        try {
            const back = await worldInfoGetDisk(name);
            const b2 = (back && (back.entries || back)) || {};
            ok = Object.keys(b2).some(k => isOwn(b2[k]) && !b2[k].disable && b2[k].constant && sameText(b2[k].content, text));
        } catch (_) { ok = false; }
        await clearPrompt(PROMPT_KEY);
        lastWrittenName = name;
        lastEffective = 'worldbook';
        lastError = ok ? '' : '写入后读回核对不到（宿主缓存可能未刷新）';
        return { ok: true, mode: 'worldbook', name, verified: ok };
    } catch (e) {
        lastError = String(e && e.message || e);
        return { ok: false, reason: lastError };
    }
}

/** 把我们自己那条从世界书摘掉（不碰提示位）。 */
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

export async function removeCraftBridge() {
    const removed = await removeOwnEntry();
    try { await clearPrompt(PROMPT_KEY); } catch (_) { /* noop */ }
    lastEffective = 'off';
    lastWrittenName = null;
    return { ok: true, removed };
}

/**
 * 每轮维护一次（由 bridge_entry.keepBridge 调用）。
 * @param {object} settings 插件设置
 * @param {object} opts { preferPrompt:boolean } 玩家选了「扩展提示位」时不再写世界书
 */
export async function keepCraftBridge(settings, opts) {
    opts = opts || {};
    if (!enabled(settings)) { await removeCraftBridge(); return 'off'; }
    const text = protocolText();
    if (!text) { await removeCraftBridge(); return 'off'; }   // 静态协议为空才移除，正常不会发生

    const preferPrompt = opts.preferPrompt === true;
    let bound = '';
    if (!preferPrompt) {
        try { bound = getActiveWorldbookName(true) || ''; } catch (_) { bound = ''; }
    }
    if (!bound) {
        // 玩家显式选了提示位：照常搬过去。否则只是名字暂时解析不出来——已写过世界书就先保持原状。
        if (!preferPrompt && lastWrittenName) {
            lastEffective = 'worldbook';
            return 'worldbook';
        }
        await removeOwnEntry();
        try { await setPrompt(PROMPT_KEY, text); } catch (_) { /* noop */ }
        lastEffective = 'prompt';
        lastWrittenName = null;
        return 'prompt';
    }
    const r = await injectCraftBridge();
    if (r.ok && r.verified) return 'worldbook';
    // 写不进去：摘掉旧条目 + 改走提示位，绝不留下过期协议
    await removeOwnEntry();
    try { await setPrompt(PROMPT_KEY, text); } catch (_) { /* noop */ }
    lastEffective = 'prompt';
    return 'prompt';
}

export function getCraftBridgeInfo() {
    return {
        name: CRAFT_BRIDGE_NAME,
        effective: lastEffective,
        worldbook: lastWrittenName,
        lastError,
        hasProtocol: !!protocolText(),
    };
}

export default {
    CRAFT_BRIDGE_NAME, isCraftBridgeName, isCraftBridgeEnabled, injectCraftBridge, removeCraftBridge,
    keepCraftBridge, getCraftBridgeInfo, resetCraftBridgeCache,
};
