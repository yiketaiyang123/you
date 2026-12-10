/**
 * core/item_bridge.js — 物品与技能生成协议 · 常驻条目
 * ============================================================================
 * 这条条目里放的是「插件 AI 为这张卡编译出来的生成协议」（lexicon.protocol）：
 * 品质档位、类型词表、属性原名、字段骨架、效果词表、禁止项。
 *
 * 与地图 / 战斗协议同一套可插拔规则（核心原则第 12 条）：
 *   ① 物品模块关掉 → 当场移除条目（不留一条「必须按格式写」的协议却没引擎接）
 *   ② 注入方式跟随 bridgeMode（提示位模式下不写世界书，否则删了又写回）
 *   ③ 删除 / 一键还原 / 完全重置 → 连带摘掉
 *
 * 与战斗协议的区别：这条协议的内容不是代码写的，是插件 AI 产出的，
 * 所以「有没有协议」取决于 lexicon_store 里有没有编译结果。
 */
import {
    getActiveWorldbookName, worldInfoGet, worldInfoSave,
    setPrompt, clearPrompt, WOA_ITEM_PROMPT_KEY,
} from './st_adapter.js';
import { getLexicon } from './lexicon_store.js';

export const ITEM_BRIDGE_NAME = '【WOA】物品生成 · 协议';
const LEGACY_NAMES = ['[WOA] 物品生成 · 协议'];
const PROMPT_KEY = WOA_ITEM_PROMPT_KEY;

let lastEffective = 'off';
let lastWrittenName = null;
let lastError = '';

export function isItemBridgeName(name) {
    const c = String(name == null ? '' : name);
    return c === ITEM_BRIDGE_NAME || LEGACY_NAMES.includes(c);
}

function isOwn(e) { return !!(e && isItemBridgeName(e.comment)); }

function sameText(a, b) {
    const n = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n').trim();
    return n(a) === n(b);
}

/** 物品与生产模块开着才维护这条协议。 */
function enabled(settings) {
    const m = settings && settings.modules;
    return !(m && m.ITEM_CRAFT === false);
}

/** 有编译结果才有内容可注入。 */
function protocolText() {
    const lex = getLexicon();
    if (!lex || !lex.protocol) return '';
    const head = '以下为《物品与技能生成协议》。产出或变更任何技能、装备、道具时必须遵守；\n'
        + '字段与用词不在协议内，该条目在战斗中不可结算。\n\n';
    return head + String(lex.protocol).trim();
}

async function ownEntry() {
    let name = '';
    try { name = getActiveWorldbookName() || ''; } catch (_) { name = ''; }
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
export async function injectItemBridge() {
    const text = protocolText();
    if (!text) { lastError = '还没有编译出物品协议'; return { ok: false, reason: lastError }; }
    try {
        const { name, key, entry, box } = await ownEntry();
        if (!name || !box) throw new Error('当前角色没有绑定世界书');
        const obj = {};
        for (const k of Object.keys(box)) obj[k] = box[k];
        const useKey = key != null ? key : String(Math.max(-1, ...Object.keys(box).filter(k => /^\d+$/.test(k)).map(Number)) + 1);
        obj[useKey] = {
            ...(entry || {}),
            uid: entry && Number.isFinite(Number(entry.uid)) ? Number(entry.uid) : nextUid(box),
            key: ['WOA', '物品', '协议'],
            keysecondary: [],
            comment: ITEM_BRIDGE_NAME,
            content: text,
            constant: true,
            selective: false,
            disable: false,
            position: 0,
            depth: 0,
            order: 103,
            probability: 100,
            useProbability: false,
        };
        await worldInfoSave(name, obj);
        let ok = false;
        try {
            const back = await worldInfoGet(name);
            const b2 = (back && (back.entries || back)) || {};
            ok = Object.keys(b2).some(k => isOwn(b2[k]) && sameText(b2[k].content, text));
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

export async function removeItemBridge() {
    const removed = await removeOwnEntry();
    try { await clearPrompt(PROMPT_KEY); } catch (_) { /* noop */ }
    lastEffective = 'off';
    return { ok: true, removed };
}

/**
 * 每轮维护一次（由 bridge_entry.keepBridge 调用）。
 * @param {object} settings 插件设置
 * @param {object} opts { preferPrompt:boolean } 玩家选了「扩展提示位」时不再写世界书
 */
export async function keepItemBridge(settings, opts) {
    opts = opts || {};
    if (!enabled(settings)) { await removeItemBridge(); return 'off'; }
    const text = protocolText();
    if (!text) { await removeItemBridge(); return 'off'; }   // 没编译过就别留空协议

    const preferPrompt = opts.preferPrompt === true;
    let bound = '';
    if (!preferPrompt) {
        try { bound = getActiveWorldbookName() || ''; } catch (_) { bound = ''; }
    }
    if (!bound) {
        await removeOwnEntry();
        try { await setPrompt(PROMPT_KEY, text); } catch (_) { /* noop */ }
        lastEffective = 'prompt';
        return 'prompt';
    }
    const r = await injectItemBridge();
    if (r.ok) return 'worldbook';
    // 写不进去：摘掉旧条目 + 改走提示位，绝不留下过期协议
    await removeOwnEntry();
    try { await setPrompt(PROMPT_KEY, text); } catch (_) { /* noop */ }
    lastEffective = 'prompt';
    return 'prompt';
}

export function getItemBridgeInfo() {
    return {
        name: ITEM_BRIDGE_NAME,
        effective: lastEffective,
        worldbook: lastWrittenName,
        lastError,
        hasProtocol: !!protocolText(),
    };
}

export default {
    ITEM_BRIDGE_NAME, isItemBridgeName, injectItemBridge, removeItemBridge,
    keepItemBridge, getItemBridgeInfo,
};
