/**
 * core/character_sheet_link.js — CharacterSheet 的分聊天存储（影子状态）
 * ============================================================================
 * 权威顺序：
 *   插件已保存的 sheet（含以后玩家在插件里改的字段）
 *   > 当前 MVU 快照导入（补新数据 / 首次进入）
 *
 * 只负责持久化与合并；具体 UI 与动作仍由上层调用。
 */

import { importFromSnapshot, mergeSheet, validateSheet } from '../src/character-sheet.js';

let deps = null;
let cached = null;
let installed = false;
let lastError = '';
let loadedAt = 0;

export function installCharacterLink(d = {}) {
    deps = d;
    cached = null;
    installed = true;
    lastError = '';
    loadedAt = 0;
    return { ok: true };
}

export function resetCharacterLink() {
    deps = null;
    cached = null;
    installed = false;
    lastError = '';
    loadedAt = 0;
    return { ok: true };
}

export function isCharacterSheetReady() {
    return !!(installed && deps && cached);
}

export function getCharacterSheet() {
    if (cached) return cached;
    if (!deps || typeof deps.snapshot !== 'function') return null;
    try {
        cached = importFromSnapshot(deps.snapshot() || {}, {
            scope: deps.scope || '',
            heroKey: deps.heroKey || '',
        });
        return cached;
    } catch (e) {
        lastError = String(e && e.message || e);
        return null;
    }
}

export async function loadCharacterSheet() {
    if (!installed || !deps) return null;
    try {
        let saved = null;
        if (typeof deps.load === 'function') saved = await deps.load();
        if (saved && validateSheet(saved).ok) {
            cached = saved;
        } else {
            cached = importFromSnapshot(deps.snapshot ? (deps.snapshot() || {}) : {}, {
                scope: deps.scope || '',
                heroKey: deps.heroKey || '',
            });
            if (typeof deps.save === 'function') await deps.save(cached);
        }
        loadedAt = Date.now();
        lastError = '';
        return cached;
    } catch (e) {
        lastError = String(e && e.message || e);
        return getCharacterSheet();
    }
}

/**
 * 刷新合并：MVU 拥有数值/装备/背包/技能；插件拥有名字、临时角色、生产面板。
 * 先让 fresh 做底，再把插件写的字段盖回去，最后把 MVU 拥有的字段强制更新。
 */
function mergeRefresh(prev, fresh) {
    if (!prev) return fresh;
    const out = mergeSheet(fresh, prev);
    out.identity = Object.assign({}, fresh.identity, {
        name: (prev.identity && prev.identity.name) || fresh.identity.name,
    });
    out.attrs = fresh.attrs;
    out.attrSlots = fresh.attrSlots;
    out.derived = fresh.derived;
    out.pools = fresh.pools;
    out.equipment = fresh.equipment;
    out.bag = fresh.bag;
    out.skills = fresh.skills;
    out.effects = fresh.effects;
    out.source = fresh.source;
    out.temporary = prev.temporary || [];
    out.craft = prev.craft || fresh.craft;
    return out;
}

/** MVU 更新后：用最新快照补字段，但保留插件已保存的字段（以后玩家改动）。 */
export async function refreshCharacterSheet() {
    if (!installed || !deps) return null;
    try {
        const fresh = importFromSnapshot(deps.snapshot ? (deps.snapshot() || {}) : {}, {
            scope: deps.scope || '',
            heroKey: deps.heroKey || '',
        });
        cached = cached ? mergeRefresh(cached, fresh) : fresh;
        if (typeof deps.save === 'function') await deps.save(cached);
        loadedAt = Date.now();
        lastError = '';
        return cached;
    } catch (e) {
        lastError = String(e && e.message || e);
        return cached;
    }
}

/** 插件 UI 自己的动作写回（以后装备/制作/状态效果都走这里）。 */
export async function updateCharacterSheet(patch) {
    if (!installed || !deps) return null;
    const base = getCharacterSheet() || {};
    cached = mergeSheet(base, patch || {});
    try {
        if (typeof deps.save === 'function') await deps.save(cached);
        loadedAt = Date.now();
        lastError = '';
    } catch (e) {
        lastError = String(e && e.message || e);
    }
    return cached;
}

export function getCharacterSheetDiag() {
    return {
        installed,
        ready: !!(installed && cached),
        loadedAt,
        lastError,
        version: cached && cached.v,
        scope: deps && deps.scope,
    };
}

export default {
    installCharacterLink, resetCharacterLink, loadCharacterSheet, refreshCharacterSheet,
    updateCharacterSheet, getCharacterSheet, getCharacterSheetDiag, isCharacterSheetReady,
};
