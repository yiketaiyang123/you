/**
 * core/storage_manager.js — 按聊天隔离的持久化层
 * ============================================================================
 * 后端分流（由 st_adapter.detectHost() 的能力探测决定）：
 *   1) TauriTavern：window.__TAURITAVERN__.api.extension.store（KV JSON）
 *      - 官方建议：TT 页面无文件系统访问，localStorage 仅 WebKit 5 MiB / Chromium 10 MiB，
 *        且"不随数据目录备份或同步"，扩展自有数据必须走 extension.store。
 *      - 存储位置 data_root/_tauritavern/extension-store/<namespace>/kv/<table>/<key>.json
 *      - namespace / table / key 只允许 [A-Za-z0-9_.-]，不能以 . 开头，不接受 . / ..
 *      - 每个 (namespace, table, key) 独立文件；用 table 作 scope，key 作数据名。
 *   2) 官方 SillyTavern：localStorage（官方扩展通行做法，键前缀 WOA:）
 *   3) 两者都不可用时：进程内 Map（只读降级，刷新即丢，UI 会提示）
 *
 * 数据域：
 *   global  设置、运行诊断
 *   chat:*  每个 (characterId, chatId) 一份场景状态 state
 *   char:*  每个角色一份世界书快照 / 接管清单
 *   maps    索引 + 每个 location_key 一份封闭地图（用 hash 做 key，避开中文命名限制）
 *   backups 导出备份
 *
 * 所有写操作串行化，避免 generate_interceptor 并发时互相覆盖（TT store 无跨 key 事务）。
 * 不使用 Array.prototype.at / Object.hasOwn / toSorted 等新 API（Android 旧 WebView 缺失）。
 */

import { detectHost } from './st_adapter.js';

export const NAMESPACE = 'world-optimizer-assistant';
const LS_PREFIX = 'WOA:';

let backend = null;          // 'tt-store' | 'localStorage' | 'memory'
let store = null;            // TT extension.store
let memory = new Map();      // 内存兜底 + 读缓存
let writeChain = Promise.resolve();

function sanitize(raw, maxLen = 80) {
    const s = String(raw ?? '').replace(/[^A-Za-z0-9_.-]/g, '_');
    const trimmed = s.replace(/^\.+/, '') || 'default';
    return trimmed.slice(0, maxLen);
}

export function hashKey(raw) {
    const s = String(raw ?? '');
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        h1 = (h1 ^ c) >>> 0;
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 = (h2 + c * (i + 7)) >>> 0;
    }
    return 'm' + h1.toString(36) + h2.toString(36);
}

function lsKey(scope, key) {
    return LS_PREFIX + sanitize(scope) + ':' + sanitize(key);
}

export async function initStorage() {
    if (backend) return getBackendInfo();
    const host = await detectHost();
    store = host.extensionStore;
    if (store && typeof store.setJson === 'function' && typeof store.tryGetJson === 'function') {
        backend = 'tt-store';
    } else if (typeof globalThis.localStorage !== 'undefined') {
        backend = 'localStorage';
    } else {
        backend = 'memory';
    }
    console.info('[WOA][storage] 后端 =', backend);
    return getBackendInfo();
}

export function getBackendInfo() {
    return { backend: backend ?? 'uninitialized', namespace: NAMESPACE };
}

/** 生成聊天级 scope（TT store 的 table / localStorage 的键段）。 */
export function chatScope(ctx) {
    const cid = sanitize(ctx?.characterId ?? 'nochar', 24);
    const chatId = sanitize(ctx?.chatId ?? ctx?.currentChatId ?? 'nochat', 40);
    return 'chat-' + cid + '-' + chatId;
}

export function charScope(ctx) {
    return 'char-' + sanitize(ctx?.characterId ?? 'nochar', 40);
}

// ---------------------------------------------------------------------------
// 底层读写
// ---------------------------------------------------------------------------

async function rawRead(scope, key) {
    const table = sanitize(scope);
    const k = sanitize(key);
    if (backend === 'tt-store') {
        const r = await store.tryGetJson({ namespace: NAMESPACE, table, key: k });
        return r?.found ? r.value : undefined;
    }
    if (backend === 'localStorage') {
        const raw = globalThis.localStorage.getItem(lsKey(table, k));
        if (raw === null) return undefined;
        try { return JSON.parse(raw); } catch (_) { return undefined; }
    }
    return memory.get(table + ':' + k);
}

async function rawWrite(scope, key, value) {
    const table = sanitize(scope);
    const k = sanitize(key);
    if (backend === 'tt-store') {
        await store.setJson({ namespace: NAMESPACE, table, key: k, value });
    } else if (backend === 'localStorage') {
        globalThis.localStorage.setItem(lsKey(table, k), JSON.stringify(value));
    } else {
        memory.set(table + ':' + k, value);
    }
    memory.set(table + ':' + k, value);
}

async function rawDelete(scope, key) {
    const table = sanitize(scope);
    const k = sanitize(key);
    if (backend === 'tt-store') {
        await store.deleteJson({ namespace: NAMESPACE, table, key: k });
    } else if (backend === 'localStorage') {
        globalThis.localStorage.removeItem(lsKey(table, k));
    }
    memory.delete(table + ':' + k);
}

async function rawKeys(scope) {
    const table = sanitize(scope);
    if (backend === 'tt-store') {
        try { return await store.listKeys({ namespace: NAMESPACE, table }); } catch (_) { return []; }
    }
    if (backend === 'localStorage') {
        const prefix = LS_PREFIX + table + ':';
        const out = [];
        for (let i = 0; i < globalThis.localStorage.length; i++) {
            const k = globalThis.localStorage.key(i);
            if (k && k.indexOf(prefix) === 0) out.push(k.slice(prefix.length));
        }
        return out;
    }
    const prefix = table + ':';
    const out = [];
    for (const k of memory.keys()) if (k.indexOf(prefix) === 0) out.push(k.slice(prefix.length));
    return out;
}

// ---------------------------------------------------------------------------
// 公共 API（写操作串行化 + 内存缓存）
// ---------------------------------------------------------------------------

export async function read(scope, key, fallback = null) {
    await initStorage();
    const ck = sanitize(scope) + ':' + sanitize(key);
    if (memory.has(ck)) return memory.get(ck);
    try {
        const v = await rawRead(scope, key);
        if (v === undefined) return fallback;
        memory.set(ck, v);
        return v;
    } catch (e) {
        console.warn('[WOA][storage] 读取失败', scope, key, e);
        return fallback;
    }
}

export function write(scope, key, value) {
    const task = writeChain.then(async () => {
        await initStorage();
        await rawWrite(scope, key, value);
    });
    // 单条失败不阻断后续写入
    writeChain = task.catch(e => console.error('[WOA][storage] 写入失败', scope, key, e));
    return task;
}

export function remove(scope, key) {
    const task = writeChain.then(async () => {
        await initStorage();
        await rawDelete(scope, key);
    });
    writeChain = task.catch(e => console.error('[WOA][storage] 删除失败', scope, key, e));
    return task;
}

export async function list(scope) {
    await initStorage();
    return rawKeys(scope);
}

// ---------------------------------------------------------------------------
// 领域便捷方法
// ---------------------------------------------------------------------------

export async function loadSettings() {
    return read('global', 'settings', null);
}

export async function saveSettings(settings) {
    return write('global', 'settings', settings);
}

export async function loadState(chatScopeName) {
    return read(chatScopeName, 'state', null);
}

export async function saveState(chatScopeName, state) {
    return write(chatScopeName, 'state', state);
}

export async function loadMapIndex() {
    return read('maps', 'index', {});
}

export async function saveMapIndex(index) {
    return write('maps', 'index', index);
}

export async function loadMap(locationKey) {
    return read('maps', hashKey(locationKey), null);
}

export async function saveMap(locationKey, map) {
    const idx = await loadMapIndex();
    const h = hashKey(locationKey);
    idx[h] = {
        location_key: String(locationKey),
        facility_name: String(map?.facility_name ?? ''),
        parent_open_coordinate: String(map?.parent_open_coordinate ?? ''),
        updated_at: new Date().toISOString(),
    };
    await saveMapIndex(idx);
    return write('maps', h, map);
}

/**
 * 精确检索（E2 结案）：坐标链唯一命中，命中即 0 API 直接渲染。
 * v4.0 严禁坐标即兴改写 / 另造别名，故【不做别名模糊兜底】——同地异名由
 * 「开放路牌只用已建档清单标准名」在源头防住，而非靠事后模糊匹配补救。
 */
export async function findMap(locationKey) {
    const exact = await loadMap(String(locationKey ?? ''));
    if (exact) return { map: exact, match: 'exact' };
    return null;
}

export async function exportAll() {
    await initStorage();
    const scopes = ['global', 'maps', 'char-default', 'backups'];
    const out = { _format: 'woa-backup-v1', exported_at: new Date().toISOString(), data: {} };
    // chat:* 通过 table 列表发现（TT）或 localStorage 前缀扫描
    let allScopes = scopes.slice();
    try {
        if (backend === 'tt-store') {
            const tables = await store.listTables({ namespace: NAMESPACE });
            allScopes = Array.from(new Set(allScopes.concat(tables)));
        } else if (backend === 'localStorage') {
            const seen = {};
            for (let i = 0; i < globalThis.localStorage.length; i++) {
                const k = globalThis.localStorage.key(i);
                if (k && k.indexOf(LS_PREFIX) === 0) {
                    const seg = k.slice(LS_PREFIX.length).split(':')[0];
                    if (seg) seen[seg] = true;
                }
            }
            allScopes = Array.from(new Set(allScopes.concat(Object.keys(seen))));
        }
    } catch (_) { /* 尽力导出 */ }
    for (const s of allScopes) {
        const keys = await list(s);
        out.data[s] = {};
        for (const k of keys) out.data[s][k] = await read(s, k, null);
    }
    return out;
}

export async function importAll(backup) {
    if (!backup || backup._format !== 'woa-backup-v1' || !backup.data) {
        throw new Error('备份格式不正确（需要 woa-backup-v1）');
    }
    for (const s of Object.keys(backup.data)) {
        for (const k of Object.keys(backup.data[s] ?? {})) {
            await write(s, k, backup.data[s][k]);
        }
    }
    return true;
}

export default {
    NAMESPACE,
    initStorage,
    getBackendInfo,
    chatScope,
    charScope,
    hashKey,
    read,
    write,
    remove,
    list,
    loadSettings,
    saveSettings,
    loadState,
    saveState,
    loadMapIndex,
    saveMapIndex,
    loadMap,
    saveMap,
    findMap,
    exportAll,
    importAll,
};
