/**
 * core/worldbook.js — 初始化扫描、接管清单、一键无损还原
 * ============================================================================
 * 【重要决策（用户确认第 3 项「按你来」）】
 * 采用「只注入 Extension Prompt 桥接协议、不改原世界书条目 disable」的方案：
 *   - 官方 ST 的世界书是全局共享文件，直接改 disable 会污染同一世界书下的所有角色卡；
 *   - TauriTavern 的 worldinfo get/edit 直写磁盘并保留键顺序，写操作风险更高；
 *   - 桥接协议改为每轮由 setExtensionPrompt 动态挂载（pipeline_interceptor），
 *     位置由代码保证，不靠「高优先级条目」措辞争优先级。
 * 因此「智能识别规则条目」仍完整保留 PRD 模块一的扫描 / 勾选清单能力，
 * 但「应用接管」只记录用户勾选的规则条目清单（供提示词拼装与还原用），
 * 不触碰任何原条目；「一键还原」清空清单并移除注入，全程 0 Token、0 磁盘写入。
 *
 * 仅在宿主完全不支持 setExtensionPrompt 时，st_adapter 才会降级为
 * 「新增一条 [WOA] 标记的常驻世界书条目」，且同样不改任何原条目。
 */

import {
    getActiveWorldbookName,
    getActiveWorldbookText,
    worldInfoGet,
    worldInfoList,
    clearAllPrompts,
} from './st_adapter.js';
import { buildFilterMessages } from '../prompts/index.js';
import { keepBridge } from './bridge_entry.js';
import { showThinking, hideThinking } from '../ui/thinking.js';
import { requestJson, describeError } from './api_client.js';
import { resolveSettingsForTask } from './task_settings.js';
import { recordSend, recordRecv, recordFail } from './transcript.js';
import { validateFilterResult, ENABLED_MODULES, summarizeWarnings } from './schema_validator.js';
import { charScope, read, write } from './storage_manager.js';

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
            _raw: e,
        });
    }
    return out;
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

    const payload = entries.map(e => ({ uid: e.uid, name: e.name, content_excerpt: e.content_excerpt }));
    const knownUids = new Set(payload.map(e => e.uid));
    let thinkingShown = false;
    try {
        const messages = buildFilterMessages({ entries: payload, enabledModules: ENABLED_MODULES });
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
        const v = validateFilterResult(r.data, { knownUids, enabledModules: ENABLED_MODULES });
        if (!v.ok) {
            return { worldName, entries, detected: [], warnings: v.warnings, error: '分类结果不合格：' + v.errors.join('；') };
        }
        return {
            worldName,
            entries,
            detected: v.value.detected_rule_entries,
            warnings: v.warnings,
            error: null,
        };
    } catch (e) {
        return { worldName, entries, detected: [], warnings: [], error: describeError(e) };
    } finally {
        if (thinkingShown) hideThinking();
    }
}

/** 保存「接管前快照」与用户勾选清单；不修改世界书条目本身。 */
export async function applyTakeover(ctx, scan, selectedUids) {
    const scope = charScope(ctx);
    const snapshot = {
        world_name: scan.worldName,
        taken_at: new Date().toISOString(),
        // 原样记录开关状态，满足 PRD「接管前自动保存原世界书条目的开关快照」
        entries: scan.entries.map(e => ({ uid: e.uid, name: e.name, disable: !!e.disable })),
        selected_uids: Array.isArray(selectedUids) ? selectedUids.slice() : [],
        modules: ENABLED_MODULES.slice(),
        // 明确标记：本插件未修改任何原条目 disable
        modified_original_entries: false,
    };
    await write(scope, 'worldbook_snapshot', snapshot);
    await write(scope, 'takeover', snapshot);

    // 立即常驻一次纯静态桥接协议（v6.0：无坐标注入，只讲 <地图节点信息> / <场景信息> 的用法）。
    // v1.2.0 按注入模式走：真实世界书条目已写入时不再重复 setExtensionPrompt。
    await keepBridge(null);
    return snapshot;
}

export async function loadTakeover(ctx) {
    return read(charScope(ctx), 'takeover', null);
}

export async function loadSnapshot(ctx) {
    return read(charScope(ctx), 'worldbook_snapshot', null);
}

/**
 * 一键无损还原：移除桥接/导演注入、清空接管清单。
 * 由于从未修改过原条目，无需回写世界书 —— 这就是「无损」的含义。
 */
export async function restoreWorldbook(ctx) {
    await clearAllPrompts();
    const scope = charScope(ctx);
    await write(scope, 'takeover', null);
    return { ok: true, worldbookModified: false, tokenCost: 0 };
}

/** 供 UI 展示的诊断文本。 */
export function takeoverSummary(snapshot) {
    if (!snapshot) return '尚未接管（未修改任何世界书条目）';
    return `已接管 ${snapshot.selected_uids?.length ?? 0} 条规则条目；世界书原条目未改动；快照时间 ${snapshot.taken_at ?? '未知'}`;
}

export { describeError, summarizeWarnings, getActiveWorldbookText };

export default {
    normalizeEntries,
    scanRuleEntries,
    applyTakeover,
    loadTakeover,
    loadSnapshot,
    restoreWorldbook,
    takeoverSummary,
};
