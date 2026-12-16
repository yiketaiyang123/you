/**
 * core/worldbook.js — 初始化扫描、冲突条目接管、一键还原
 * ============================================================================
 * 【策略变更 · 2026-12-09 用户拍板】
 * 旧策略：只注入桥接协议，从不改原世界书条目 disable（当初「按你来」时的选择）。
 * 新策略：**关掉与已激活功能冲突的原生条目，用桥接协议替换**，并支持一键还原。
 *
 * 为什么必须关：角色卡自带的《战斗协议》把结算权交给正文 AI，并要求它输出
 * <action_info> 面板；插件要在本地结算，两者不可能并存 —— 不关就一定打架，
 * 而且谁赢取决于提示词顺序，不是我们能控制的。
 *
 * 关哪些不由编号决定：每张卡的规则条目编号、名称都不一样（有的在 45/46，
 * 有的叫「战斗规则」「修为体系」），所以一律由**初始化任务让插件 AI 现场筛**：
 *   scanRuleEntries() → detected_rule_entries[{uid, entry_name, mapped_module}]
 *   → 玩家在弹窗里按模块勾选 → applyTakeover() 只关勾选的那些 uid。
 *
 * 安全边界（用户口径）：
 *   - 只操作**当前角色卡绑定的那本世界书**（酒馆通常一卡一书），不碰全局世界书、
 *     不碰额外绑定；
 *   - 改之前先把「每条的 disable 原值」落盘成快照，快照写不成功就绝不往下走；
 *   - 一键还原按快照逐条写回，并读回核对；
 *   - 只改 disable 一个字段，不碰 content / key / position。
 */

import {
    getActiveWorldbookName,
    getActiveWorldbookText,
    worldInfoGet,
    worldInfoGetDisk,
    worldInfoSave,
    worldInfoList,
    clearAllPrompts,
    WOA_BRIDGE_NAME,
    WOA_BRIDGE_UID,
} from './st_adapter.js';
import { buildFilterMessages } from '../prompts/index.js';
import { keepBridge, removeBridge } from './bridge_entry.js';
import { isCombatBridgeName } from './combat_bridge.js';
import { showThinking, hideThinking } from '../ui/thinking.js';
import { requestJson, describeError } from './api_client.js';
import { resolveSettingsForTask } from './task_settings.js';
import { recordSend, recordRecv, recordFail } from './transcript.js';
import { validateFilterResult, activeModules, summarizeWarnings } from './schema_validator.js';
import { charScope, read, write } from './storage_manager.js';

/**
 * MVU 变量规则条目：它们是角色卡的数据层，不是「和插件抢结算」的规则。
 * 接管时绝不能关；旧版本如果误关了，repairProtectedEntries 会按快照恢复。
 */
export function isProtectedEntry(e) {
    const name = String(e?.name ?? e?.comment ?? '');
    return /变量输出规则|变量更新规则|变量更新规范|变量输出规范/i.test(name);
}

/** 把世界书条目对象归一化为资产一需要的轻量数组（只取前 200 字）。 */
export function normalizeEntries(raw) {
    const entries = (raw && typeof raw === 'object') ? (raw.entries ?? raw) : {};
    const keys = Array.isArray(entries) ? entries.map((_, i) => i) : Object.keys(entries);
    const out = [];
    for (const k of keys) {
        const e = entries[k];
        if (!e || typeof e !== 'object') continue;
        const uid = String(e.uid ?? k);
        const name = String(e.comment ?? e.name ?? (Array.isArray(e.key) ? e.key.join('/') : '') ?? uid);
        const content = String(e.content ?? e.content_excerpt ?? '');
        out.push({
            uid,
            name: name.trim() || uid,
            content_excerpt: content.slice(0, 200),
            disable: !!e.disable,
            protected: isProtectedEntry({ name }),
            _raw: e,
        });
    }
    return out;
}

/**
 * 我们插件自己写的常驻条目（地图协议 / 战斗协议）不算「可接管的原生规则」。
 * 它们本身就是替换品：被分类器选中再关掉，等于接管刚装的协议把自己关了。
 */
function isOwnResidentEntry(e) {
    const name = String(e?.name ?? '');
    if (!name) return false;
    if (name === WOA_BRIDGE_NAME || isCombatBridgeName(name)) return true;
    return String(e?.uid ?? '') === WOA_BRIDGE_UID;
}

/**
 * 扫描当前角色绑定的世界书，并调用资产一分类。
 * @returns {{worldName:string|null, entries:Array, detected:Array, warnings:string[], error:string|null}}
 */
export async function scanRuleEntries(settings, ctx = {}) {
    let worldName = getActiveWorldbookName();
    let entries = [];
    try {
        if (!worldName) {
            const list = await worldInfoList();
            if (list.length === 1) worldName = list[0];
        }
        if (worldName) entries = normalizeEntries(await worldInfoGet(worldName));
    } catch (e) {
        return { worldName, entries: [], detected: [], warnings: [], error: '世界书读取失败：' + String(e?.message ?? e) };
    }
    if (!worldName || !entries.length) {
        return {
            worldName, entries: [], detected: [], warnings: [],
            error: '未找到当前角色绑定的世界书或世界书为空。请先在角色设置里绑定世界书，或手动选择文件。',
        };
    }

    const payload = entries
        .filter(e => !isOwnResidentEntry(e) && !e.protected)
        .map(e => ({ uid: e.uid, name: e.name, content_excerpt: e.content_excerpt }));
    const knownUids = new Set(payload.map(e => e.uid));
    // 只让分类器输出【当前激活】的模块：玩家关掉战斗，就不该有条目被归到 COMBAT_SYSTEM
    const modules = activeModules(settings);
    let thinkingShown = false;
    try {
        const messages = buildFilterMessages({ entries: payload, enabledModules: modules });
        const eff = resolveSettingsForTask(settings, 'filter');
        showThinking('scan'); thinkingShown = true;
        await recordSend('filter', messages, `模型 ${eff.model || '默认'} · ${eff.channel || 'auto'}`);
        let r;
        try {
            r = await requestJson(messages, eff);
            await recordRecv('filter', r?.data, `${r?.latencyMs ?? '?'}ms · 开局筛选`);
        } catch (e) {
            await recordFail('filter', e);
            throw e;
        }
        const v = validateFilterResult(r.data, { knownUids, enabledModules: modules });
        if (!v.ok) {
            return { worldName, entries, detected: [], warnings: v.warnings, error: '分类结果不合格：' + v.errors.join('；') };
        }
        return {
            worldName,
            entries,
            detected: v.value.detected_rule_entries,
            warnings: v.warnings,
            error: null,
            modules,
        };
    } catch (e) {
        return { worldName, entries, detected: [], warnings: [], error: describeError(e), modules };
    } finally {
        if (thinkingShown) hideThinking();
    }
}

/* ------------------------------------------------------------------ 关闭/还原 */

/**
 * 世界书读取结果可能是 { entries: {...} } 也可能是扁平的 { "0": {...} }。
 * 这里统一取出「条目映射表」，写回时仍交给 worldInfoSave（它内部会包成 { entries }）。
 */
function entryMapOf(raw) {
    if (!raw || typeof raw !== 'object') return {};
    if (raw.entries && typeof raw.entries === 'object' && !Array.isArray(raw.entries)) return raw.entries;
    return raw;
}

/** 按 uid 找条目的 key。条目自带 uid 优先，否则退回 key 本身（与 normalizeEntries 同口径）。 */
function findEntryKey(map, uid) {
    const target = String(uid);
    const keys = Object.keys(map || {});
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const e = map[k];
        if (!e || typeof e !== 'object') continue;
        if (String(e.uid ?? k) === target) return k;
    }
    return null;
}

/**
 * 应用接管：**真的把勾选条目关掉**，然后用桥接协议替换。
 *
 * 顺序不能变：先落盘快照 → 再改条目 → 读回核对。
 * 快照写不成功就抛错退出，绝不出现「关了但还原不回来」。
 *
 * @param {object} ctx
 * @param {object} scan   scanRuleEntries 的返回
 * @param {string[]} selectedUids 玩家勾选的条目 uid（不是条目名，uid 才能唯一命中）
 * @param {object} [opts] { dryRun: true 只算不改 }
 * @returns {Promise<object>} { ok, world_name, closed, skipped, verified, snapshot }
 */
export async function applyTakeover(ctx, scan, selectedUids, opts = {}) {
    const scope = charScope(ctx);
    const worldName = String((scan && scan.worldName) || '');
    const requestedUids = Array.isArray(selectedUids) ? selectedUids.map(String) : [];
    const protectedUids = new Set((scan && Array.isArray(scan.entries) ? scan.entries : [])
        .filter(e => e.protected || isProtectedEntry(e))
        .map(e => String(e.uid)));
    const blockedUids = requestedUids.filter(uid => protectedUids.has(uid));
    const uids = requestedUids.filter(uid => !protectedUids.has(uid));

    if (!worldName) throw new Error('当前角色卡没有绑定世界书，无法接管');
    if (!scan || !Array.isArray(scan.entries)) throw new Error('扫描结果为空，请先重新扫描');

    // 1) 快照先落盘。里面必须含「每条的 disable 原值」，这是还原的唯一依据。
    const snapshot = {
        world_name: worldName,
        taken_at: new Date().toISOString(),
        entries: scan.entries.map(e => ({ uid: String(e.uid), name: e.name, disable: !!e.disable })),
        selected_uids: uids,
        modules: Array.isArray(scan.modules) ? scan.modules.slice() : [],
        modified_original_entries: false,   // 真正改成功后置 true
    };
    await write(scope, 'worldbook_snapshot', snapshot);

    const result = {
        ok: true,
        world_name: worldName,
        selected: uids.length,
        closed: 0,
        skipped: [],     // 条目已找不到 / uid 对不上
        protectedSkipped: blockedUids,  // MVU 变量规则：永不接管
        alreadyOff: 0,   // 本来就是禁用的，不用改
        verified: false,
        dryRun: opts.dryRun === true,
    };
    if (!uids.length) {
        result.verified = true;
        await write(scope, 'takeover', Object.assign({}, snapshot, { modified_original_entries: false }));
        await keepBridge(null);
        return Object.assign({ snapshot }, result);
    }

    // 2) 读出条目、按 uid 精确改 disable
    let map = {};
    try {
        map = entryMapOf(await worldInfoGet(worldName));
    } catch (e) {
        throw new Error('读取世界书失败：' + String(e?.message ?? e));
    }

    for (let i = 0; i < uids.length; i++) {
        const uid = uids[i];
        const key = findEntryKey(map, uid);
        if (key === null) { result.skipped.push(uid); continue; }
        const e = map[key];
        if (e.disable === true) { result.alreadyOff++; continue; }
        if (opts.dryRun !== true) e.disable = true;
        result.closed++;
    }

    // 3) 写回。宿主不支持写回时如实报错，不假装成功。
    if (!result.dryRun && result.closed > 0) {
        try {
            await worldInfoSave(worldName, map);
        } catch (e) {
            throw new Error('写回世界书失败（条目未改动）：' + String(e?.message ?? e));
        }

        // 4) 读回核对：确认勾选的条目确实变成 disable=true
        let after = {};
        try { after = entryMapOf(await worldInfoGetDisk(worldName)); } catch (_) { after = {}; }
        let offOk = 0;
        for (let i = 0; i < uids.length; i++) {
            const k = findEntryKey(after, uids[i]);
            if (k !== null && after[k] && after[k].disable === true) offOk++;
        }
        result.verified = offOk === result.closed + result.alreadyOff;
        if (!result.verified) {
            result.note = '写回后读回核对不一致：可能宿主用了缓存。刷新世界书面板再看一次，或用「一键还原」回滚。';
        }
    } else {
        result.verified = true;
    }

    const finalSnap = Object.assign({}, snapshot, {
        modified_original_entries: !result.dryRun && result.closed > 0,
        closed_uids: uids.slice(),
        closed_at: new Date().toISOString(),
    });
    await write(scope, 'worldbook_snapshot', finalSnap);
    await write(scope, 'takeover', finalSnap);

    // 5) 关完才算接管完成：常驻一次桥接协议（世界书模式会写 [WOA] 条目）
    await keepBridge(null);

    return Object.assign({ snapshot: finalSnap }, result);
}

export async function loadTakeover(ctx) {
    return read(charScope(ctx), 'takeover', null);
}

export async function loadSnapshot(ctx) {
    return read(charScope(ctx), 'worldbook_snapshot', null);
}

/**
 * 修复旧版本误关的 MVU 变量规则。
 * 只恢复「快照原始 disable=false 且本次 takeover 的 closed_uids 里包含它」的条目，
 * 不碰玩家原本就关着的条目（例如 DLC 变量规则）。
 */
export async function repairProtectedEntries(ctx) {
    const scope = charScope(ctx);
    let snap = null;
    try { snap = await read(scope, 'worldbook_snapshot', null); } catch (_) { snap = null; }
    if (!snap || !snap.world_name || !Array.isArray(snap.entries)) return { ok: true, repaired: 0, uids: [] };
    const closed = new Set((snap.closed_uids || []).map(String));
    const protectedRows = snap.entries.filter(e => isProtectedEntry(e) && e.disable === false && closed.has(String(e.uid)));
    if (!protectedRows.length) return { ok: true, repaired: 0, uids: [] };

    try {
        const map = entryMapOf(await worldInfoGet(snap.world_name));
        const repaired = [];
        for (const rec of protectedRows) {
            const key = findEntryKey(map, rec.uid);
            if (key === null) continue;
            if (map[key].disable === true) { map[key].disable = false; repaired.push(String(rec.uid)); }
        }
        if (repaired.length) await worldInfoSave(snap.world_name, map);
        return { ok: true, repaired: repaired.length, uids: repaired };
    } catch (e) {
        return { ok: false, repaired: 0, uids: [], error: '恢复变量规则失败：' + String(e?.message ?? e) };
    }
}

/**
 * 一键还原：把快照里每条条目的 disable 原值逐条写回。
 *
 * 注意：这里必须按快照恢复，而不是「全部设成 false」——
 * 有的条目在接管前本来就是禁用的（作者自己关掉的），一律置 false 会把它打开，
 * 反而污染了原来的世界书。
 */
export async function restoreWorldbook(ctx) {
    const scope = charScope(ctx);
    let snap = null;
    try { snap = await read(scope, 'worldbook_snapshot', null); } catch (_) { snap = null; }
    if (!snap) { try { snap = await read(scope, 'takeover', null); } catch (_) { snap = null; } }

    const out = { ok: true, restored: 0, failed: [], worldbookModified: false, tokenCost: 0 };
    if (!snap || !snap.world_name || !Array.isArray(snap.entries)) {
        await clearAllPrompts();
        try { await removeBridge(); } catch (_) { /* noop */ }
        await write(scope, 'takeover', null);
        return out;
    }

    try {
        const map = entryMapOf(await worldInfoGet(snap.world_name));
        for (let i = 0; i < snap.entries.length; i++) {
            const rec = snap.entries[i];
            const key = findEntryKey(map, rec.uid);
            if (key === null) { out.failed.push(rec.uid); continue; }
            const want = !!rec.disable;
            if (map[key].disable !== want) {
                map[key].disable = want;
                out.restored++;
            }
        }
        if (out.restored > 0) {
            await worldInfoSave(snap.world_name, map);
            out.worldbookModified = true;

            // 读回核对
            const after = entryMapOf(await worldInfoGet(snap.world_name));
            let bad = 0;
            for (let i = 0; i < snap.entries.length; i++) {
                const rec = snap.entries[i];
                const k = findEntryKey(after, rec.uid);
                if (k !== null && !!after[k].disable !== !!rec.disable) bad++;
            }
            out.verified = bad === 0;
            if (bad > 0) out.note = '有 ' + bad + ' 条还原后与快照不一致，刷新世界书面板确认。';
        } else {
            out.verified = true;
        }
    } catch (e) {
        out.ok = false;
        out.error = '还原世界书失败：' + String(e?.message ?? e);
        return out;
    }

    await clearAllPrompts();
    // 还原卡内规则后，四条插件协议必须一起摘掉；否则旧卡规则和插件协议会同时生效。
    try { await removeBridge(); } catch (_) { /* noop */ }
    await write(scope, 'takeover', null);
    return out;
}

/** 供 UI 展示的诊断文本。 */
export function takeoverSummary(snapshot) {
    if (!snapshot) return '尚未接管（未修改任何世界书条目）';
    const n = Array.isArray(snapshot.selected_uids) ? snapshot.selected_uids.length : 0;
    const changed = snapshot.modified_original_entries === true;
    return '已关闭 ' + n + ' 条冲突条目'
        + (changed ? '（原条目 disable 已改写，可一键还原）' : '（仅记录清单，未改动原条目）')
        + '；世界书「' + (snapshot.world_name || '未知') + '」；快照时间 ' + (snapshot.taken_at || '未知');
}

export { describeError, summarizeWarnings, getActiveWorldbookText };

export default {
    normalizeEntries,
    scanRuleEntries,
    applyTakeover,
    loadTakeover,
    loadSnapshot,
    restoreWorldbook,
    repairProtectedEntries,
    isProtectedEntry,
    takeoverSummary,
};
