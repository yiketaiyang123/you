/**
 * core/bridge_entry.js — 桥接协议的「真实世界书条目注入」
 * ============================================================================
 * 用户第 10 轮明确拍板「按现在的真实条目注入」：好处是玩家可以直接在酒馆
 * 世界书页面调整、兼容性更好。v4.0 桥接协议 META 允许「高优先级常驻世界书
 * 条目 或 setExtensionPrompt」二选一，位置由代码保证。
 *
 * 本模块只**新增 / 更新 / 删除自己那一条** [WOA] 标记条目，绝不改任何原生条目的
 * 开关（延续 worldbook.js 的「零污染」边界）。宿主不支持 WI 写回时自动降级为
 * setExtensionPrompt，功能不中断。
 *
 * 注意：成功写入世界书后会 clearPrompt('WOA_BRIDGE')，避免同一份协议被注入两次。
 *
 * v1.4.0：写入改走宿主自带的保存函数（立即写盘 + 刷新宿主内存缓存）。此前直接调
 * HTTP 接口只写文件，正文 AI 一直在用旧缓存，所以「插件里看得见、正文 AI 看不到」。
 * 写完再从磁盘读回核对一次，宿主不支持或核对不到时如实说明走了哪条通道。
 */
import {
    getActiveWorldbookName, worldInfoGet, worldInfoGetDisk, worldInfoSave,
    setPrompt, clearPrompt, tryOpenWorldbookPanel,
    WOA_BRIDGE_NAME, WOA_BRIDGE_UID,
} from './st_adapter.js';
import { buildBridgePrompt, getActiveSettings } from '../prompts/index.js';
import { keepCombatBridge, getCombatBridgeInfo, removeCombatBridge, resetCombatBridgeCache } from './combat_bridge.js';
import { keepItemBridge, removeItemBridge, getItemBridgeInfo, resetItemBridgeCache } from './item_bridge.js';
import { keepCraftBridge, removeCraftBridge, getCraftBridgeInfo, resetCraftBridgeCache } from './craft_bridge.js';

export const BRIDGE_NAME = WOA_BRIDGE_NAME;
export const BRIDGE_UID = WOA_BRIDGE_UID;

function isBridge(e, k) {
    // comment 是主判据；uid 兼容 v1.4.1 及以前写入的字符串 uid 条目
    return !!(e && (e.comment === BRIDGE_NAME || String(e.uid ?? k) === BRIDGE_UID));
}

/**
 * 世界书条目的 uid 必须是【数字】。v1.4.1 之前写的是字符串 'woa_bridge_map_explore'，
 * SillyTavern 前端按数字 uid 建索引，字符串条目会被静默丢掉——表现为「插件说写成功了，
 * 世界书里却搜不到」。这里改成取现有最大 uid + 1。
 */
function nextUid(obj) {
    let max = 0;
    for (const k of Object.keys(obj ?? {})) {
        const e = obj[k];
        const n = Number(e && typeof e === 'object' ? e.uid : k);
        if (Number.isFinite(n) && n > max) max = n;
    }
    return Math.floor(max) + 1;
}

/** 从磁盘读回，核对桥接条目是否真的落盘（正文一致才算，避免读到旧缓存）。 */
async function verifyWritten(name, expectText) {
    try {
        const raw = await worldInfoGetDisk(name);
        for (const k of Object.keys(raw ?? {})) {
            const e = raw[k];
            if (!isBridge(e, k)) continue;
            if (!e.disable && e.constant && sameBridgeText(e.content, expectText)) return true;
        }
    } catch (_) { /* noop */ }
    return false;
}

/**
 * 注入模式（模块级 + 由入口从 settings.bridgeMode 恢复）：
 *  - 'prompt'     ：扩展提示位。注意该位置实际在【主提示词之后、聊天记录之前】，深度参数对它无效；
 *  - 'worldbook'  ：角色卡世界书常驻条目（position 0 / depth 0），经宿主 ctx.saveWorldInfo
 *    写入，写盘的同时刷新 worldInfoCache；管线 clearPrompt 避免重复注入。
 * 换了角色卡而新世界书没有该条目时自动回落扩展提示位。
 */
let bridgeMode = 'worldbook';
let lastEffective = null;   // 最近一次 keepBridge 的实际生效模式（UI 展示用）
let lastWrittenName = null; // 最近一次成功写入的世界书名（诊断展示用）

/** 最近一次实际生效的注入模式（设置页展示用）。 */
export function getBridgeMode() { return lastEffective ?? bridgeMode; }
/** 诊断用：偏好 / 实际生效 / 最近写入的世界书。 */
export function getBridgeInfo() {
    return {
        pref: bridgeMode, effective: lastEffective ?? bridgeMode, worldbook: lastWrittenName,
        combat: getCombatBridgeInfo(), item: getItemBridgeInfo(), craft: getCraftBridgeInfo(),
    };
}
/** 配置的注入偏好；由入口从 settings.bridgeMode 恢复，或由设置页动作切换。 */
export function getBridgePref() { return bridgeMode; }
export function setBridgeMode(m) {
    bridgeMode = (m === 'worldbook') ? 'worldbook' : 'prompt';
    lastEffective = null;
}

/** 切换聊天 / 角色后调用：清掉「某世界书是否含桥接条目」的缓存。 */
export function invalidateBridgeCache() {
    lastWrittenName = null;
    lastEffective = null;
    ensureFailUntil = 0;
    try { resetCombatBridgeCache(); } catch (_) { /* noop */ }
    try { resetItemBridgeCache(); } catch (_) { /* noop */ }
    try { resetCraftBridgeCache(); } catch (_) { /* noop */ }
}

/**
 * 把我们自己那条桥接条目标记为 disable（只改这一个字段，不碰任何原生条目）。
 * 用在「条目已过期、但覆盖写不进去」的场合：不关掉它，正文 AI 就永远读旧协议
 * （旧实现此时还会清掉提示位的新正文，等于把新版本主动扔掉）。
 */
async function disableOwnBridgeEntry() {
    try {
        const name = await resolveName();
        if (!name) return false;
        const raw = await worldInfoGet(name);
        const obj = {};
        let hit = false;
        for (const k of Object.keys(raw ?? {})) {
            const e = raw[k];
            if (isBridge(e, k) && !(e && e.disable === true)) {
                obj[k] = { ...e, disable: true };
                hit = true;
            } else {
                obj[k] = e;
            }
        }
        if (!hit) return false;
        await worldInfoSave(name, obj);

        return true;
    } catch (_) { return false; }
}

/**
 * 当前世界书里那条桥接条目的正文（没有则 null）。
 * 只用来判断「协议是否过期」——v6.3 加了战斗段，旧条目不会自己变。
 */
async function activeWorldbookBridgeContent() {
    const name = getActiveWorldbookName(true);
    if (!name) return null;
    try {
        const raw = await worldInfoGet(name);
        for (const k of Object.keys(raw ?? {})) {
            const e = raw[k];
            if (!isBridge(e, k)) continue;
            // 被关掉的条目视同「没有」：这样下一轮会重新尝试写入，而不是判定为一致
            if (e.disable === true || !e.constant) return null;
            return String(e.content ?? '');
        }
    } catch (_) { /* noop */ }
    return null;
}

/** 比正文时忽略行尾差异，避免每次启动都误判为「过期」而重写一遍。 */
export function sameBridgeText(a, b) {
    const norm = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n').trim();
    return norm(a) === norm(b);
}

/**
 * 管线统一调用：按当前模式常驻桥接协议，绝不双份注入。
 * 世界书模式下若当前角色的世界书里没有条目（刚升级上来 / 换了角色卡 / 条目被手动
 * 删除），**自动补写一次**；若条目在但正文与当前版本不一致（协议升级），也覆盖一次。
 * 补写连续失败则退避 5 分钟，期间回落扩展提示位，保证正文 AI 始终拿得到协议。
 */
let ensureFailUntil = 0;

// 四条协议共享一份世界书，串行读改写，避免快速切换时相互覆盖。
let maintenance = Promise.resolve();
export function keepBridge(settings) {
    const bound = getActiveWorldbookName(true);
    const task = maintenance.then(() => {
        const now = getActiveWorldbookName(true);
        // 只有「两边都取到且不同」才算换了书。某一瞬间取不到（切聊天 / 上下文未就绪）
        // 不代表换书——原来这里直接 return，会让整轮不维护，协议随机消失一轮。
        if (bound && now && bound !== now) return;
        return maintainBridges(settings);
    });
    maintenance = task.catch(() => {});
    return task;
}

/**
 * 设置页按钮、接管等「直接写世界书」的动作也排进同一条队列。
 * 四条协议共用一本世界书，并发「读→改→写」会互相覆盖（后写的用旧副本），
 * 表现为条目随机丢失。**不要在 keepBridge 内部调用本函数（会死锁）**。
 */
export function queueBridgeTask(fn) {
    const task = maintenance.then(() => fn());
    maintenance = task.catch(() => {});
    return task;
}

async function maintainBridges(settings) {
    // 战斗协议是独立条目：跟着同一个入口统一维护，避免 8 个调用点各写一遍。
    // 模块关掉时它会被移除，这就是「可插拔」的落点。
    try {
        const st = settings || getActiveSettings();
        // 战斗协议跟随玩家选的注入方式：提示位模式下不再往世界书写条目
        await keepCombatBridge(st, { preferPrompt: bridgeMode !== 'worldbook' });
        // 物品/技能一条独立静态协议；生产协议已停止注入（2026-12-17），
        // 这里只确保玩家世界书里遗留的那条被摘掉。
        await keepItemBridge(st, { preferPrompt: bridgeMode !== 'worldbook' });
        await keepCraftBridge();
    } catch (e) { console.warn('[WOA] 常驻协议维护失败', e); }

    if (settings?.modules?.MAP_EXPLORE === false) {
        await disableOwnBridgeEntry();
        await clearPrompt('WOA_BRIDGE');
        lastEffective = 'off';
        lastWrittenName = null;
        return 'off';
    }
    let effective = 'prompt';
    if (bridgeMode === 'worldbook') {
        // 没进角色会话 / 这张卡没绑世界书时，绝不写盘。
        let bound = '';
        try { bound = getActiveWorldbookName(true) || ''; } catch (_) { bound = ''; }
        if (!bound) {
            // 名字暂时解析不出来 ≠ 这张卡没绑世界书。已经写过世界书就先保持原状，
            // 别把协议从世界书搬到提示位来回抖（这正是「时而有时而无」的一半原因）。
            if (lastWrittenName) {
                lastEffective = 'worldbook';
                return 'worldbook';
            }
            try { await setPrompt('WOA_BRIDGE', buildBridgePrompt({ settings })); } catch (_) { /* noop */ }
            lastEffective = 'prompt';
            return 'prompt';
        }
        const want = getBridgeText(settings);
        const cur = await activeWorldbookBridgeContent();
        const missing = cur == null;
        const stale = !missing && !sameBridgeText(cur, want);
        let verified = !missing && !stale;
        if ((missing || stale) && Date.now() > ensureFailUntil) {
            const pref = bridgeMode;
            let r = null;
            try { r = await injectBridge(settings); } catch (e) { r = { ok: false, reason: String(e?.message ?? e) }; }
            bridgeMode = pref;                       // 自动补写不改变玩家选的偏好
            const wrote = !!(r && r.ok && r.mode === 'worldbook' && r.verified !== false);
            if (wrote) {
                verified = r.name === bound;
                console.info('[WOA] 桥接条目已' + (stale ? '升级（内容与当前版本不一致，已覆盖）' : '自动补写')
                    + '到世界书「' + r.name + '」');
            } else {
                // 写不进去 / 读回核对不到：绝不能继续让旧条目生效。
                // 关掉我们自己那条，改由扩展提示位注入当前版本正文。
                const off = await disableOwnBridgeEntry();
                ensureFailUntil = Date.now() + 5 * 60 * 1000;
                console.warn('[WOA] 桥接条目' + (stale ? '升级' : '补写') + '失败（' + (r?.reason ?? '未知') + '）'
                    + (off ? '，已关闭旧条目并改走扩展提示位' : '，5 分钟内回落扩展提示位'));
            }
        }
        if (verified && getActiveWorldbookName(true) === bound) {
            lastWrittenName = bound;
            effective = 'worldbook';
            try { await clearPrompt('WOA_BRIDGE'); } catch (_) { /* noop */ }
        } else {
            try { await setPrompt('WOA_BRIDGE', buildBridgePrompt({ settings })); } catch (_) { /* noop */ }
        }
    } else {
        await disableOwnBridgeEntry();
        try { await setPrompt('WOA_BRIDGE', buildBridgePrompt({ settings })); } catch (_) { /* noop */ }
    }
    lastEffective = effective;
    return effective;
}

function resolveName() { return getActiveWorldbookName(true); }

function nextKey(obj) {
    let max = -1;
    for (const k of Object.keys(obj)) {
        if (/^\d+$/.test(k)) max = Math.max(max, Number(k));
    }
    return String(max + 1);
}

/** 当前生效的协议正文：玩家编辑过则用编辑稿，否则用内置稿；两者都补破限头部与附加设定。 */
export function getBridgeText(settings) {
    return buildBridgePrompt({ settings });
}

/** 写入（或覆盖）桥接协议条目；失败降级为扩展提示位。 */
export async function injectBridge(settings) {
    const text = getBridgeText(settings);
    try {
        const name = await resolveName();
        if (!name) throw new Error('未找到当前角色绑定的世界书');
        const raw = await worldInfoGet(name);
        const obj = {};
        for (const k of Object.keys(raw ?? {})) obj[k] = raw[k];
        let key = null;
        for (const k of Object.keys(obj)) {
            if (isBridge(obj[k], k)) { key = k; break; }
        }
        const prev = (key && obj[key] && typeof obj[key] === 'object') ? obj[key] : null;
        if (!key) key = nextKey(obj);
        const uid = (prev && Number.isFinite(Number(prev.uid))) ? Number(prev.uid) : nextUid(obj);
        obj[key] = {
            ...(prev ?? {}),
            uid,
            // key 留两个占位词：世界书面板的搜索框按触发词匹配，key 为空的条目搜不出来。
            // constant=true 的常驻条目不受 key 影响，这两个词只是为了让玩家能在面板里找到它。
            key: ['WOA', '桥接'],
            keysecondary: [],
            comment: BRIDGE_NAME,
            content: text,
            constant: true,        // 绿灯常驻，每轮都在
            selective: false,
            disable: false,
            // 位置 0 = 排在角色描述之前（宿主忽略非「@D 深度」位置的 depth）。
            // 协议只约束「入口停笔 + MAP_SIGNAL + 纯净叙事」，是常驻规则，放这里够用；
            // 每轮的地图简报另走「本轮用户消息之后」的通道，不依赖这个位置。
            position: 0,
            depth: 0,
            order: 100,
            probability: 100,
            useProbability: false,
        };
        const channel = await worldInfoSave(name, obj);
        const verified = await verifyWritten(name, text);
        if (!verified) {
            await disableOwnBridgeEntry();
            throw new Error('地图协议写入后未能核对现用正文');
        }
        await clearPrompt('WOA_BRIDGE');

        lastWrittenName = name;
        bridgeMode = 'worldbook';
        lastEffective = 'worldbook';
        return {
            ok: true, mode: 'worldbook', name, key, text, degraded: false,
            channel, cacheRefreshed: channel === 'host-cache', verified,
            // http-only：宿主没有提供保存函数，文件已写但宿主缓存未刷新
            note: channel === 'host-cache'
                ? (verified ? '' : '宿主保存函数已返回，但从磁盘读回时没找到该条目，刷新页面后再确认一次')
                : '宿主未提供缓存刷新接口：条目已写入文件，刷新页面后正文 AI 才能读到',
        };
    } catch (e) {
        // 宿主不支持 WI 写回（TT 常见）→ 退回扩展提示位，位置仍由代码保证
        try { await setPrompt('WOA_BRIDGE', text); } catch (_) { /* noop */ }
        bridgeMode = 'prompt';
        return {
            ok: true, mode: 'prompt', name: null, key: null, text, degraded: true,
            reason: String(e?.message ?? e),
        };
    }
}

/** 删除注入的桥接协议条目（世界书 + 扩展提示位都清）。 */
export async function removeBridge() {
    let removed = false;
    // 战斗协议也一起摘掉：它是常驻条目，留着一条「交手前停笔、等插件结算」的协议
    // 而没有引擎接单，正文 AI 会在每场战斗前停住不动——插件被停用/重置时最坏的情况。
    let combatRemoved = false;
    try {
        const rc = await removeCombatBridge();
        combatRemoved = !!(rc && rc.removed);
    } catch (_) { /* noop */ }
    try { await removeItemBridge(); } catch (_) { /* noop */ }
    try { await removeCraftBridge(); } catch (_) { /* noop */ }
    try {
        const name = await resolveName();
        if (name) {
            const raw = await worldInfoGet(name);
            const obj = {};
            let hit = false;
            for (const k of Object.keys(raw ?? {})) {
                if (isBridge(raw[k], k)) { hit = true; continue; }
                obj[k] = raw[k];
            }
            if (hit) { await worldInfoSave(name, obj); removed = true; }

        }
    } catch (_) { /* noop */ }
    try { await clearPrompt('WOA_BRIDGE'); } catch (_) { /* noop */ }
    bridgeMode = 'prompt';
    lastEffective = 'prompt';
    lastWrittenName = null;
    return { ok: true, removed: removed || combatRemoved, removedCombat: combatRemoved };
}

/** 在世界书中定位：尝试打开宿主世界书面板，返回是否成功。 */
export function locateBridge() {
    return tryOpenWorldbookPanel();
}

/** 恢复默认：清空玩家编辑稿并重新注入。 */
export async function resetBridge(settings) {
    const next = { ...(settings ?? {}), bridgeText: '' };
    const r = await injectBridge(next);
    return { ...r, settings: next };
}

export default {
    BRIDGE_NAME, BRIDGE_UID,
    getBridgeMode, getBridgePref, setBridgeMode, getBridgeInfo, invalidateBridgeCache, keepBridge,
    getBridgeText, injectBridge, removeBridge, locateBridge, resetBridge,
};
