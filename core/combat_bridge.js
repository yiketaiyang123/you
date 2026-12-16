/**
 * core/combat_bridge.js — 战斗系统 · 独立桥接协议
 * ============================================================================
 * 为什么单独一条：
 *   核心原则第 12 条要求「每种功能独立开关 + 独立桥接协议 + 独立 API + 独立放行」。
 *   v6.3 把战斗段塞进地图协议，结果是：
 *     · 关掉战斗模块，正文 AI 照样收到战斗规则（不可插拔）
 *     · 改地图协议会牵连战斗规则
 *     · 玩家在世界书里只能看到一条「地图与空间探索」，战斗不可见
 *   所以拆成一条独立常驻条目：`[WOA] 战斗系统 · 桥接协议`。
 *
 * 行为与地图协议同一套：优先写角色卡原生世界书；没绑定世界书 / 写不进去时
 * 回落扩展提示位；写失败会把我们自己那条旧条目标记 disable，绝不让旧协议继续生效。
 * 区别只有一个：**战斗模块关闭时主动移除**（地图模块的开关逻辑不在这里管）。
 */
import {
    getActiveWorldbookName, worldInfoGet, worldInfoGetDisk, worldInfoSave,
    setPrompt, clearPrompt, WOA_COMBAT_PROMPT_KEY,
} from './st_adapter.js';
import { buildCombatBridgePrompt } from '../prompts/index.js';

export const COMBAT_BRIDGE_NAME = '【WOA】战斗系统 · 桥接协议';
// 与地图条目同一套命名（全角括号），玩家在世界书列表里一眼能认出是我们写的。
// 早期草稿用过半角括号，这里同时认，避免旧条目变成没人管的孤儿常驻条目。
const LEGACY_NAMES = ['[WOA] 战斗系统 · 桥接协议'];
const PROMPT_KEY = WOA_COMBAT_PROMPT_KEY;

let lastEffective = 'off';
let lastWrittenName = null;
let lastError = '';
let failUntil = 0;
let failedBook = '';

/** 切换聊天 / 角色时清空缓存（由 bridge_entry.invalidateBridgeCache 调用）。 */
export function resetCombatBridgeCache() {
    lastEffective = 'off';
    lastWrittenName = null;
    lastError = '';
    failUntil = 0;
    failedBook = '';
}

/** 这条名字（世界书条目 comment / name）是不是我们写的战斗协议。 */
export function isCombatBridgeName(name) {
    const c = String(name == null ? '' : name);
    return c === COMBAT_BRIDGE_NAME || LEGACY_NAMES.includes(c);
}

function isOwn(e) {
    return !!(e && isCombatBridgeName(e.comment));
}

function sameText(a, b) {
    const n = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n').trim();
    return n(a) === n(b);
}

function enabled(settings) {
    const m = settings && settings.modules;
    return !(m && m.COMBAT_SYSTEM === false);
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

/** 写入 / 覆盖战斗协议条目。失败返回原因，由上层回落提示位。 */
export async function injectCombatBridge() {
    const text = buildCombatBridgePrompt();
    try {
        const { name, key, entry, box } = await ownEntry();
        if (!name || !box) throw new Error('当前角色没有绑定世界书');
        const obj = {};
        for (const k of Object.keys(box)) obj[k] = box[k];
        const useKey = key != null ? key : String(Math.max(-1, ...Object.keys(box).filter(k => /^\d+$/.test(k)).map(Number)) + 1);
        obj[useKey] = {
            ...(entry || {}),
            uid: entry && Number.isFinite(Number(entry.uid)) ? Number(entry.uid) : nextUid(box),
            key: ['WOA', '战斗', '桥接'],
            keysecondary: [],
            comment: COMBAT_BRIDGE_NAME,
            content: text,
            constant: true,
            selective: false,
            disable: false,
            position: 0,
            depth: 0,
            order: 101,
            probability: 100,
            useProbability: false,
        };
        await worldInfoSave(name, obj);
        // 读回核对（走磁盘）：宿主可能只写了文件没刷缓存
        let ok = false;
        try {
            const back = await worldInfoGetDisk(name);
            const b2 = (back && (back.entries || back)) || {};
            ok = Object.keys(b2).some(k => isOwn(b2[k]) && !b2[k].disable && b2[k].constant && sameText(b2[k].content, text));
        } catch (_) { ok = false; }
        await clearPrompt(PROMPT_KEY);
        lastWrittenName = name;
        lastEffective = 'worldbook';
        lastError = ok ? '' : '写入后读回核对不到（可能只写了文件、宿主缓存未刷新）';
        return { ok: true, mode: 'worldbook', name, verified: ok };
    } catch (e) {
        lastError = String(e && e.message || e);
        return { ok: false, reason: lastError };
    }
}

/** 把我们自己那条从世界书里摘掉（不碰提示位）。 */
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

/** 移除战斗协议（条目 + 提示位都清）。战斗模块关闭时调用。 */
export async function removeCombatBridge() {
    const removed = await removeOwnEntry();
    try { await clearPrompt(PROMPT_KEY); } catch (_) { /* noop */ }
    lastEffective = 'off';
    lastWrittenName = null;
    return { ok: true, removed };
}

/** 把自己那条旧条目标 disable（写不进去时的降级，避免旧协议继续生效）。 */
async function disableOwn() {
    try {
        const { name, key, entry, box } = await ownEntry();
        if (!name || !box || key == null || !entry || entry.disable === true) return false;
        const obj = {};
        for (const k of Object.keys(box)) obj[k] = (k === key) ? { ...entry, disable: true } : box[k];
        await worldInfoSave(name, obj);
        return true;
    } catch (_) { return false; }
}

/**
 * 每轮/每次协议变更时调用（由 bridge_entry.keepBridge 统一驱动）。
 * @returns {'worldbook'|'prompt'|'off'}
 */
export async function keepCombatBridge(settings, opts = {}) {
    if (!enabled(settings)) {
        await removeCombatBridge();
        return 'off';
    }
    const text = buildCombatBridgePrompt();
    // 玩家在设置页选了「扩展提示位」模式：战斗协议也必须跟着走提示位。
    // 否则会出现「地图走提示位、战斗仍写世界书」两套行为，而且删条目后下一轮又被写回来。
    const preferPrompt = opts.preferPrompt === true;
    let bound = '';
    if (!preferPrompt) {
        try { bound = getActiveWorldbookName(true) || ''; } catch (_) { bound = ''; }
    }
    if (!bound) {
        // 玩家显式选了提示位：照常搬过去。
        // 否则只是名字暂时解析不出来（切聊天 / 上下文未就绪）——已经写过世界书就先保持原状，
        // 别把协议在「世界书 ↔ 提示位」之间来回搬（条目会随机消失）。
        if (!preferPrompt && lastWrittenName) {
            lastEffective = 'worldbook';
            return 'worldbook';
        }
        // 进提示位之前先把世界书里我们自己那条摘掉：两处都注入 = 上下文里两份同样的话
        await removeOwnEntry();
        try { await setPrompt(PROMPT_KEY, text); } catch (_) { /* noop */ }
        lastEffective = 'prompt';
        lastWrittenName = null;
        return 'prompt';
    }

    const { entry } = await ownEntry();
    const missing = !entry || entry.disable === true || !entry.constant;
    const stale = !missing && !sameText(entry.content, text);
    if ((missing || stale) && (bound !== failedBook || Date.now() > failUntil)) {
        const r = await injectCombatBridge();
        if (!(r.ok && r.mode === 'worldbook' && r.verified)) {
            const off = await disableOwn();
            failedBook = bound;
            failUntil = Date.now() + 5 * 60 * 1000;
            console.warn('[WOA] 战斗协议' + (stale ? '升级' : '补写') + '失败（' + (r.reason || lastError || '未知') + '）'
                + (off ? '，已关闭旧条目并改走扩展提示位' : '，回落扩展提示位'));
            try { await setPrompt(PROMPT_KEY, text); } catch (_) { /* noop */ }
            lastEffective = 'prompt';
            return 'prompt';
        }
    }

    const after = await ownEntry();
    if (after.name === bound && after.entry?.constant && !after.entry.disable && sameText(after.entry.content, text)) {
        try { await clearPrompt(PROMPT_KEY); } catch (_) { /* noop */ }
        lastEffective = 'worldbook';
        lastWrittenName = after.name;
    } else {
        try { await setPrompt(PROMPT_KEY, text); } catch (_) { /* noop */ }
        lastEffective = 'prompt';
    }
    return lastEffective;
}

export function getCombatBridgeInfo() {
    return { effective: lastEffective, name: COMBAT_BRIDGE_NAME, worldbook: lastWrittenName, lastError };
}

export default { COMBAT_BRIDGE_NAME, injectCombatBridge, removeCombatBridge, keepCombatBridge, getCombatBridgeInfo, resetCombatBridgeCache };
