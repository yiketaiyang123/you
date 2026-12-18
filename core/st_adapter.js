/**
 * core/st_adapter.js — 宿主能力探测与版本兼容层
 * ============================================================================
 * 这是整个插件【唯一】接触宿主的地方。上层模块只依赖本文件导出的稳定 facade，
 * 从而同时兼容：
 *   - 官方 SillyTavern 1.18+ / 1.19+（Node + Express，浏览器或本地访问）
 *   - TauriTavern 2.5.x（前端同步上游 1.19.1，后端为 Rust/Tauri v2，含 Android WebView）
 *
 * 已按官方 release 分支源码与 TT 文档核验的事实：
 *   - manifest.generate_interceptor 是字符串，值为 globalThis[key] 上的函数名，
 *     调用签名 (chat, contextSize, abort, type) 且被 await（extensions.js:2024-2049）。
 *   - globalThis.SillyTavern = { libs, getContext }（script.js:293-296）是跨版本稳定入口。
 *   - setExtensionPrompt(key, value, position, depth, scan, role, filter)（script.js:8926）。
 *     extension_prompt_types: NONE=-1 / IN_PROMPT=0 / IN_CHAT=1 / BEFORE_PROMPT=2。
 *   - eventSource / event_types 由 /scripts/events.js 导出（events.js:3,113）。
 *   - 世界书：POST /api/worldinfo/get {name}、POST /api/worldinfo/edit {name,data}。
 *     TT 的 get/edit 直写磁盘并保留未知字段与键顺序，/api/worldinfo/list 亦提供。
 *   - TT 的 /proxy/<URL> 为上游 CORS 代理，目标来源首次使用需原生授权。
 *   - TT 页面无文件系统访问、localStorage 仅 5~10 MiB 且不随数据目录迁移，
 *     扩展自有数据应使用 window.__TAURITAVERN__.api.extension.store。
 *
 * 【关键设计】本文件不使用任何静态 import 宿主模块。静态 import 某个不存在的路径
 * 会让整个 ESM 模块图加载失败（TT 会把缺失资源回退成 index.html，报
 * "Extension module is not JavaScript"）。全部改为运行时动态 import + try/catch 探测，
 * 每个能力都有降级路径，任何单一能力缺失都不会导致插件整体不加载。
 */

const PROMPT_TYPES = Object.freeze({
    NONE: -1,
    IN_PROMPT: 0,
    IN_CHAT: 1,
    BEFORE_PROMPT: 2,
});

const PROMPT_ROLES = Object.freeze({ SYSTEM: 0, USER: 1, ASSISTANT: 2 });

/** events.js 中的事件名常量（源码核验），用于 events.js 不可用时仍能工作。 */
export const EVENT_TYPES = Object.freeze({
    APP_READY: 'app_ready',
    APP_INITIALIZED: 'app_initialized',
    MESSAGE_SENT: 'message_sent',
    MESSAGE_RECEIVED: 'message_received',
    MESSAGE_UPDATED: 'message_updated',
    // 楼层删除 / 编辑 / swipe（官方 events.js 核验的字符串）——数据回滚用
    MESSAGE_DELETED: 'message_deleted',
    MESSAGE_EDITED: 'message_edited',
    MESSAGE_SWIPED: 'message_swiped',
    MESSAGE_SWIPE_DELETED: 'message_swipe_deleted',
    MORE_MESSAGES_LOADED: 'more_messages_loaded',
    CHAT_CHANGED: 'chat_id_changed',
    GENERATION_ENDED: 'generation_ended',
    GENERATION_STARTED: 'generation_started',
    // Generate() 内、组装 prompt 之前 await 发出（script.js:4321）。监听器被逐个 await，
    // 所以这里是唯一能「卡住不让发」的钩子；且它在读取 #send_textarea 之前（4401），
    // 改写输入框即可让本轮请求带上注入。
    GENERATION_AFTER_COMMANDS: 'GENERATION_AFTER_COMMANDS',
    // 纯文本补全（textgen / kobold 等）拼好整段 prompt 后 await 发出（script.js:4031）。
    GENERATE_AFTER_COMBINE_PROMPTS: 'generate_after_combine_prompts',
    USER_MESSAGE_RENDERED: 'user_message_rendered',
    CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
    STREAM_TOKEN_RECEIVED: 'stream_token_received',
    WORLDINFO_UPDATED: 'worldinfo_updated',
    // 宿主本轮真正注入正文 AI 的世界书条目（§15 实发集订阅）
    WORLD_INFO_ACTIVATED: 'world_info_activated',
    WORLDINFO_ENTRIES_LOADED: 'worldinfo_entries_loaded',
    WORLDINFO_SCAN_DONE: 'worldinfo_scan_done',
    // 最终请求数组已组装、尚未发出（payload: { chat, dryRun }）。
    // TauriTavern 不调用 manifest 的 generate_interceptor，这是它唯一能改「本次真正
    // 发出去的 chat」的钩子；官方 ST 也会发，用它兜底不会重复（见 pipeline 的 claimedKey）。
    CHAT_COMPLETION_PROMPT_READY: 'chat_completion_prompt_ready',
});

/**
 * 生成类型（constants.js:36-43）。swipe / regenerate / quiet / impersonate 会重复触发
 * 拦截器，必须排除，否则状态被推进两次、Token 翻倍。
 */
export const NON_ADVANCING_TYPES = Object.freeze([
    'swipe', 'regenerate', 'quiet', 'impersonate', 'continue',
]);

// 模块探测候选：优先绝对路径（两端资源根均为 /），再退回到相对路径。
// 注意 st_adapter.js 位于 core/ 子目录，相对路径需 5 级 .. 才能到站点根。
const PATHS = Object.freeze({
    context: ['/scripts/st-context.js', '/script.js', '../../../../../script.js'],
    prompt: ['/script.js', '/scripts/script.js', '../../../../../script.js', '../../../../../scripts/extensions.js'],
    events: ['/scripts/events.js', '/script.js', '../../../../../script.js'],
    formatter: ['/scripts/message-formatter.js', '../../../../../script.js'],
});

let hostCache = null;
let csrfToken = null;

/** 简易内存事件总线：宿主 eventSource 不可用时的兜底。 */
function createFallbackBus() {
    const handlers = new Map();
    return {
        on(name, fn) {
            if (!handlers.has(name)) handlers.set(name, new Set());
            handlers.get(name).add(fn);
            return () => handlers.get(name)?.delete(fn);
        },
        emit(name, ...args) {
            const set = handlers.get(name);
            if (!set) return;
            for (const fn of Array.from(set)) {
                try { fn(...args); } catch (e) { console.error('[WOA][bus]', name, e); }
            }
        },
    };
}

async function probeModule(paths, pick) {
    for (const path of paths) {
        try {
            const mod = await import(/* webpackIgnore: true */ path);
            const picked = pick(mod);
            if (picked) return { mod, value: picked, path };
        } catch (_) {
            // 版本差异造成的 404 / HTML 回包 / 解析失败均属正常探测，静默继续
        }
    }
    return null;
}

function safeCall(fn, fallback) {
    try { return typeof fn === 'function' ? fn() : fallback; } catch (e) { return fallback; }
}

/** 获取带 CSRF 的请求头（ST 与 TT 都要求；TT 的 /csrf-token 返回固定 token）。 */
async function requestHeaders() {
    // 宿主上下文自带的 getRequestHeaders() 已包含 CSRF 等必要头，优先使用
    const ctx = hostCache?.getContext?.();
    if (typeof ctx?.getRequestHeaders === 'function') {
        try {
            const h = ctx.getRequestHeaders();
            if (h && typeof h === 'object') return { ...h, 'Content-Type': 'application/json' };
        } catch (_) { /* 回退到手工 CSRF */ }
    }
    if (!csrfToken) {
        try {
            const r = await fetch('/csrf-token', { cache: 'no-store' });
            const d = await r.json();
            csrfToken = d?.token ?? d?.csrfToken ?? (typeof d === 'string' ? d : null);
        } catch (_) { /* 某些部署无 CSRF，继续不带 token */ }
    }
    const headers = { 'Content-Type': 'application/json' };
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
    return headers;
}

async function postJson(path, body) {
    const res = await fetch(path, {
        method: 'POST',
        headers: await requestHeaders(),
        body: JSON.stringify(body),
        cache: 'no-cache',
    });
    if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
    return res;
}

/**
 * 探测并构建宿主 facade。幂等，可在 APP_READY 前调用（会等待一次微任务重试）。
 * @returns {Promise<object>} host
 */
export async function detectHost() {
    if (hostCache) return hostCache;

    const isTT = !!(globalThis.__TAURITAVERN__ || globalThis.__TAURITAVERN_MAIN_READY__);
    const host = {
        isTT,
        version: 'unknown',
        isAndroid: /Android/i.test(String(globalThis.navigator?.userAgent ?? '')),
        capabilities: {},
        promptChannel: 'none',
        bus: null,
        eventTypes: EVENT_TYPES,
        extensionStore: null,
    };

    // ---------- 1) getContext：优先官方全局 ABI ----------
    if (typeof globalThis.SillyTavern?.getContext === 'function') {
        host.getContext = () => safeCall(() => globalThis.SillyTavern.getContext(), {});
        host.capabilities.context = 'globalThis.SillyTavern.getContext';
    } else {
        const r = await probeModule(PATHS.context, m => m.getContext);
        if (r) {
            host.getContext = () => safeCall(() => r.value(), {});
            host.capabilities.context = r.path + '#getContext';
        } else {
            host.getContext = () => ({});
            host.capabilities.context = 'unavailable (degraded)';
        }
    }

    // ---------- 2) eventSource / event_types ----------
    // getContext() 在 ST 1.19 直接暴露 eventSource / eventTypes（st-context.js:138-139），
    // 比动态 import 更稳定，优先使用；TT 保留上游前端，同样适用。
    const fallbackBus = createFallbackBus();
    const ctx = host.getContext();
    let ev = null;
    if (ctx?.eventSource && ctx?.eventTypes) {
        ev = { value: { eventSource: ctx.eventSource, event_types: ctx.eventTypes }, path: 'getContext()' };
    }
    if (!ev) ev = await probeModule(PATHS.events, m => (m.eventSource && m.event_types ? m : null));
    if (!ev) {
        const libs = globalThis.SillyTavern?.libs;
        if (libs?.eventSource && libs?.event_types) ev = { value: libs };
    }
    if (ev) {
        const es = ev.value.eventSource;
        host.eventTypes = { ...EVENT_TYPES, ...(ev.value.event_types || {}) };
        host.bus = {
            on(name, fn) {
                if (typeof es?.on === 'function') {
                    es.on(name, fn);
                    return () => { try { es.off?.(name, fn); } catch (_) { /* noop */ } };
                }
                return fallbackBus.on(name, fn);
            },
            emit(name, ...args) {
                try { es?.emit?.(name, ...args); } catch (_) { /* noop */ }
                fallbackBus.emit(name, ...args);
            },
        };
        host.capabilities.events = ev.path ?? 'globalThis.SillyTavern.libs';
    } else {
        host.bus = fallbackBus;
        host.capabilities.events = 'fallback-bus (DOM driven)';
    }

    // ---------- 3) setExtensionPrompt ----------
    // getContext() 直接暴露 setExtensionPrompt（st-context.js:153），优先使用。
    // 仅当宿主版本较老、上下文未暴露时才回退到动态 import 或世界书降级。
    if (typeof ctx?.setExtensionPrompt === 'function') {
        host.setExtensionPrompt = ctx.setExtensionPrompt;
        host.capabilities.prompt = 'getContext().setExtensionPrompt';
        host.promptChannel = 'extension-prompt';
    } else {
        const pr = await probeModule(PATHS.prompt, m => (typeof m.setExtensionPrompt === 'function' ? m.setExtensionPrompt : null));
        if (pr) {
            host.setExtensionPrompt = pr.value;
            host.capabilities.prompt = pr.path + '#setExtensionPrompt';
            host.promptChannel = 'extension-prompt';
        } else if (typeof globalThis.SillyTavern?.libs?.setExtensionPrompt === 'function') {
            host.setExtensionPrompt = globalThis.SillyTavern.libs.setExtensionPrompt;
            host.capabilities.prompt = 'libs.setExtensionPrompt';
            host.promptChannel = 'extension-prompt';
        } else {
            host.setExtensionPrompt = null;
            host.capabilities.prompt = 'unavailable -> worldbook-fallback';
            host.promptChannel = 'worldbook-fallback';
        }
    }

    // ---------- 4) TT 扩展持久化 store ----------
    try {
        const ready = globalThis.__TAURITAVERN__?.ready ?? globalThis.__TAURITAVERN_MAIN_READY__;
        if (ready && typeof ready.then === 'function') await ready;
        host.extensionStore = globalThis.__TAURITAVERN__?.api?.extension?.store ?? null;
        host.capabilities.store = host.extensionStore
            ? 'window.__TAURITAVERN__.api.extension.store'
            : (isTT ? 'unavailable -> localStorage' : 'official ST -> extensionSettings/localStorage');
    } catch (e) {
        host.capabilities.store = 'probe failed -> localStorage';
    }

    // ---------- 5) MessageFormatter（可选，用于视觉层剥离 MAP_SIGNAL 注释） ----------
    const fm = await probeModule(PATHS.formatter, m => m.MessageFormatter ?? null);
    host.MessageFormatter = fm?.value ?? null;
    host.capabilities.formatter = fm ? fm.path + '#MessageFormatter' : 'unavailable (HTML comment is invisible anyway)';

    // ---------- 6) 版本信息（尽力而为） ----------
    try {
        const r = await fetch('/version', { cache: 'no-store' });
        const d = await r.json();
        host.version = String(d?.agent ?? d?.version ?? d?.client ?? 'unknown');
        host.versionRaw = d;
    } catch (_) { /* 版本探测失败不影响功能 */ }

    hostCache = host;
    console.info('[WOA] 宿主探测完成', {
        isTT: host.isTT,
        version: host.version,
        isAndroid: host.isAndroid,
        capabilities: host.capabilities,
    });
    return host;
}

export function getHost() {
    return hostCache;
}

/** 等待宿主就绪：APP_READY 事件或 globalThis.SillyTavern 出现，最多等 15 秒。 */
export async function waitForHostReady(timeoutMs = 15000) {
    const host = await detectHost();
    const already = () => typeof globalThis.SillyTavern?.getContext === 'function' || !!globalThis.__TAURITAVERN__;
    if (already()) return host;
    return new Promise(resolve => {
        let done = false;
        const finish = () => { if (!done) { done = true; clearInterval(timer); clearTimeout(deadline); resolve(host); } };
        const off = host.bus?.on(EVENT_TYPES.APP_READY, finish);
        const timer = setInterval(() => { if (already()) finish(); }, 250);
        const deadline = setTimeout(() => { off?.(); finish(); }, timeoutMs);
    });
}

// 提示词门面只依赖 prompts/*.js 与两个纯函数模块，不会反过来依赖本文件，无循环。
import { stripInjection } from '../prompts/index.js';

// ---------------------------------------------------------------------------
// Prompt 注入（含降级）
// ---------------------------------------------------------------------------

const WOA_WI_TAG = '[WOA]';

/**
 * 桥接协议条目名。桥接协议只给正文主 AI 看，插件 AI 不需要（第 12 轮用户指示），
 * 所以 getActiveWorldbookText 默认跳过这一条。常量放这里是因为 bridge_entry 依赖本文件。
 */
export const WOA_BRIDGE_NAME = '【WOA】地图与空间探索 · 桥接协议';
export const WOA_BRIDGE_UID = 'woa_bridge_map_explore';
// 战斗协议在地图协议之外单独占一个提示位（世界书写不进去时的回落）。
// 键名放这里是为了 clearAllPrompts 能一并清掉，避免残留一条没人管的常驻协议。
export const WOA_COMBAT_PROMPT_KEY = 'WOA_COMBAT_BRIDGE';
// 物品生成协议同理由（世界书写不进去时回落提示位）
export const WOA_ITEM_PROMPT_KEY = 'WOA_ITEM_BRIDGE';
// 生产制作协议独立一条（世界书写不进去时回落提示位）
export const WOA_CRAFT_PROMPT_KEY = 'WOA_CRAFT_BRIDGE';

function isBridgeEntry(e, k) {
    const c = String(e?.comment ?? '');
    // 所有 WOA 自己的常驻协议都只给正文 AI，不能反过来喂给插件 AI
    // （地图 / 战斗 / 物品技能 / 生产四条都跳过，避免“拿协议去分析协议”）。
    return !!(e && (c === WOA_BRIDGE_NAME
        || String(e.uid ?? k) === WOA_BRIDGE_UID
        || c.indexOf('【WOA】') === 0
        || c.indexOf('[WOA]') === 0));
}

function woaEntryUid(key) {
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
    return 990000 + (h % 900);
}

/**
 * 降级通道：setExtensionPrompt 不可用时，新增/更新一条属于本插件的常驻世界书条目。
 * 只增改带 [WOA] 标记的条目，绝不修改任何原条目的 disable，符合「无损接管」决策。
 */
async function worldbookFallbackSet(key, value) {
    const name = getActiveWorldbookName(true);
    if (!name && !value) return;
    if (!name) throw new Error('未找到当前角色绑定的世界书，无法使用降级注入通道');
    const data = await worldInfoGet(name);
    const entries = (data && typeof data === 'object') ? (data.entries ?? data) : {};
    const label = WOA_WI_TAG + ' ' + key;
    const existing = Object.keys(entries).find(k => entries[k]?.comment === label);
    if (!value && existing == null) return;
    let uid = existing == null ? woaEntryUid(key) : entries[existing].uid;
    if (existing == null) {
        const used = new Set(Object.values(entries).map(e => Number(e?.uid)));
        while (entries[uid] || used.has(uid)) uid++;
    }
    const slot = existing ?? String(uid);
    if (value) {
        entries[slot] = {
            uid,
            key: [],
            keysecondary: [],
            comment: `${WOA_WI_TAG} ${key}`,
            content: String(value),
            constant: true,
            selective: false,
            order: 100,
            position: 0,
            disable: false,
            probability: 100,
            useProbability: true,
            depth: 0,
        };
    } else {
        delete entries[slot];
    }
    await worldInfoSave(name, entries);
}

async function worldbookFallbackClearAll() {
    const name = getActiveWorldbookName(true);
    if (!name) return;
    try {
        const data = await worldInfoGet(name);
        const entries = (data && typeof data === 'object') ? (data.entries ?? data) : {};
        let changed = false;
        for (const k of Object.keys(entries)) {
            if (String(entries[k]?.comment ?? '').startsWith(WOA_WI_TAG)) { delete entries[k]; changed = true; }
        }
        if (changed) await worldInfoSave(name, entries);
    } catch (e) { console.warn('[WOA] 降级通道清理失败', e); }
}

/**
 * 注入一条 Extension Prompt。
 * @param {string} key   唯一键（如 WOA_BRIDGE / WOA_DIRECTOR）
 * @param {string} value 文本；空串表示清除
 * @param {object} opts  { position, depth, scan, role, filter }
 */
export async function setPrompt(key, value, opts = {}) {
    const host = await detectHost();
    if (host.setExtensionPrompt) {
        host.setExtensionPrompt(
            key,
            String(value ?? ''),
            opts.position ?? (value ? PROMPT_TYPES.IN_PROMPT : PROMPT_TYPES.NONE),
            opts.depth ?? 0,
            opts.scan ?? false,
            opts.role ?? PROMPT_ROLES.SYSTEM,
            opts.filter ?? null,
        );
        return 'extension-prompt';
    }
    await worldbookFallbackSet(key, value);
    return 'worldbook-fallback';
}

export async function clearPrompt(key) {
    return setPrompt(key, '', { position: PROMPT_TYPES.NONE });
}

// ---------------------------------------------------------------------------
// 常驻状态块（v1.5.0 快速模式）
//  用扩展提示位承载「当前 / 已探索 / 相邻未进入」三段状态：每轮组装 prompt 时由宿主
//  自动插入，不写聊天记录、不依赖玩家点任何按钮、swipe 后依然在。
//  位置默认 IN_CHAT + depth 1：排在最后一条消息之前，作为本轮用户输入的参考资料。
// ---------------------------------------------------------------------------
/** 写入常驻状态块；空串等价于清除。 */
export async function setResidentPrompt(text, opts = {}) {
    const body = String(text ?? '');
    if (!body) return clearResidentPrompt();
    return setPrompt('WOA_STAGE', body, {
        position: opts.position ?? PROMPT_TYPES.IN_CHAT,
        depth: opts.depth ?? 1,
        role: PROMPT_ROLES.SYSTEM,
    });
}

/** 清除常驻状态块（切慢速模式 / 离开封闭场所 / 停用时调用）。 */
export async function clearResidentPrompt() {
    return setPrompt('WOA_STAGE', '', { position: PROMPT_TYPES.NONE });
}

export async function clearAllPrompts() {
    const host = await detectHost();
    await clearPrompt('WOA_BRIDGE');
    await clearPrompt(WOA_COMBAT_PROMPT_KEY);
    await clearPrompt(WOA_ITEM_PROMPT_KEY);
    await clearPrompt(WOA_CRAFT_PROMPT_KEY);
    await clearPrompt('WOA_DIRECTOR');
    await clearPrompt('WOA_STAGE');
    if (host.promptChannel === 'worldbook-fallback') await worldbookFallbackClearAll();
}

/** 注册消息渲染钩子，视觉层剥离 MAP_SIGNAL 注释（聊天文件里仍保留，按用户确认的边界）。 */
export async function installSignalCommentHook() {
    const host = await detectHost();
    const MF = host.MessageFormatter;
    if (!MF || typeof MF.addHook !== 'function') return false;
    try {
        // 信号注释整段去掉；地图信息块保留内容、只去掉标签行本身
        // （界面上不显示 <地图节点信息> 这类标记）。
        MF.addHook(
            (mes) => String(mes)
                .replace(/<!--\s*(?:MAP|BATTLE)_SIGNAL:[\s\S]*?-->/g, '')
                .replace(/^[ \t]*<\/?(?:地图节点信息|场景信息|Plugin_Director_Guide)>[ \t]*$/gm, ''),
            { stage: MF.stage?.BEFORE_REGEX ?? 'beforeRegex' },
        );
        return true;
    } catch (e) {
        console.warn('[WOA] 渲染钩子注册失败（HTML 注释本身已不可见，不影响功能）', e);
        return false;
    }
}

function isUserMsg(m) { return m?.is_user === true || m?.is_user === 'true'; }

/**
 * 给正文 AI 的场景素材写进「本轮用户消息之后」（§21.1 硬规则）。
 * 两处都写：
 *  1) 聊天记录里最后一条用户消息（chat[i].mes）——界面上可见，重 swipe / 续写时仍在；
 *  2) 拦截器收到的 coreChat（宿主本轮真正发出去的数组）——它在拦截器之前已从聊天
 *     记录克隆过，必须单独写，否则这一次请求看不到。
 * 幂等：写之前先剥掉旧的注入块。
 * @param {Array}  coreChat 拦截器第一个参数；不是数组时只写聊天记录
 * @param {string} text     注入文本；空串表示清除
 * @returns {boolean} 是否找到了可写的用户消息
 */
export function injectIntoUserTurn(coreChat, text) {
    const payload = String(text ?? '');
    const inRecord = appendToLastUserMessage(payload);
    let inRequest = false;
    if (Array.isArray(coreChat)) {
        for (let i = coreChat.length - 1; i >= 0; i--) {
            const m = coreChat[i];
            if (!m || !isUserMsg(m) || typeof m.mes !== 'string') continue;
            const base = stripInjection(m.mes);
            const next = payload ? base + '\n\n' + payload : base;
            if (next !== m.mes) m.mes = next;
            inRequest = true;
            break;
        }
    }
    return inRequest || inRecord;
}

/** 写回聊天记录里最后一条用户消息；返回是否找到了这条消息。 */
function appendToLastUserMessage(payload) {
    const ctx = hostCache?.getContext?.() ?? {};
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (!m || !isUserMsg(m) || typeof m.mes !== 'string') continue;
        const base = stripInjection(m.mes);
        const next = payload ? base + '\n\n' + payload : base;
        if (next !== m.mes) m.mes = next;
        return true;
    }
    return false;
}

/**
 * 给「已经格式化的最终请求数组」里的最后一条 user 消息追加文本。
 * 结构与 ST 聊天记录不同（这里是 { role, content }），是 CHAT_COMPLETION_PROMPT_READY
 * 的入参，也是 TauriTavern 上唯一一定能改到「本次真正发出去的内容」的地方。
 * 幂等：先剥旧块再追加，重复触发不会叠加。
 * @param {Array} chat   [{ role:'system'|'user'|'assistant', content:string }]
 * @param {string} text  注入文本；空串表示清除
 * @returns {boolean} 是否改动了数组
 */
export function injectIntoPromptArray(chat, text) {
    if (!Array.isArray(chat)) return false;
    const payload = String(text ?? '');
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (!m || String(m.role ?? '').toLowerCase() !== 'user') continue;
        const base = stripInjection(String(m.content ?? ''));
        const next = payload ? base + '\n\n' + payload : base;
        if (next !== m.content) m.content = next;
        return true;
    }
    return false;
}

// ---------------------------------------------------------------------------
// 发送框（本轮注入的唯一可靠落点）
//   ST 的 Generate() 时序（script.js:4321 / 4401 / 4402 / 4453）：
//     await emit(GENERATION_AFTER_COMMANDS)
//     → textareaText = $('#send_textarea').val()
//     → $('#send_textarea').val('')
//     → sendMessageAsUser(textareaText)  → chat.push → 组装 prompt → 发主 AI
//   所以在 AFTER_COMMANDS 里把「玩家原话 + 注入块」写回输入框，本轮请求必然带上；
//   不改聊天记录、不额外渲染，也不依赖各宿主是否实现 generate_interceptor。
// ---------------------------------------------------------------------------

const SEND_AREA_SELECTOR = '#send_textarea, textarea#send_textarea, textarea[name="send_textarea"]';

/** 读发送框当前内容（未剥注入的原始值）。 */
export function readSendTextarea() {
    try {
        const el = document.querySelector(SEND_AREA_SELECTOR);
        return el ? String(el.value ?? '') : '';
    } catch (_) { return ''; }
}

/** 写发送框：改值 + 触发 input（ST 的自动高度 / 草稿监听依赖它）。 */
export function writeSendTextarea(text) {
    try {
        const el = document.querySelector(SEND_AREA_SELECTOR);
        if (!el) return false;
        el.value = String(text ?? '');
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
    } catch (_) { return false; }
}

/**
 * 把注入块追加到发送框里的玩家原话之后。
 * 幂等：先剥旧块再追加；输入框已被清空（时序晚了）时返回 false，交给后面的数组通道补。
 * @param {string} text 注入文本
 * @param {string} [expectedBase] 期望的原话；给了就核对（防止覆盖玩家在等待期间新打的字）
 * @returns {boolean} 是否成功写入
 */
export function injectIntoSendTextarea(text, expectedBase) {
    let el = null;
    try { el = document.querySelector(SEND_AREA_SELECTOR); } catch (_) { el = null; }
    if (!el) return false;
    const payload = String(text ?? '');
    const base = stripInjection(String(el.value ?? '')).replace(/\s+$/, '');
    if (!base) return false;                 // 已清空：本轮不写，避免把玩家原话丢了
    if (typeof expectedBase === 'string' && base !== expectedBase.trim()) return false; // 玩家改了内容
    const next = payload ? base + '\n\n' + payload : base;
    if (next === el.value) return true;
    return writeSendTextarea(next);
}

/** 发送框里是否有玩家原话（剥掉注入块后仍非空）。 */
export function hasSendTextareaInput() {
    return !!stripInjection(readSendTextarea()).trim();
}

/**
 * 宿主是否正在生成回复。
 *
 * 为什么不读 script.js 里的 isGenerating：它是模块内变量，1.19 只导出给同包代码，
 * 没有挂到 window（已核 script.js:604）。能跨扩展用的稳定信号是「停止按钮」：
 * 生成开始时酒馆把 #mes_stop 置为 display:flex（script.js:3529），结束再隐藏（3535）。
 * 取不到该元素时按「没在生成」处理——宁可多发一次，也不要在能发的时候卡住。
 */
export function isHostGenerating() {
    try {
        const el = document.querySelector('#mes_stop');
        if (!el) return false;
        const cs = globalThis.getComputedStyle ? globalThis.getComputedStyle(el) : null;
        if (cs) return cs.display !== 'none' && cs.visibility !== 'hidden';
        return el.offsetParent !== null;
    } catch (_) { return false; }
}

// ---------------------------------------------------------------------------
// 世界书原语（跨版本 HTTP，ST 与 TT 均支持）
// ---------------------------------------------------------------------------

export async function worldInfoList() {
    try {
        const res = await fetch('/api/worldinfo/list', { cache: 'no-store' });
        if (!res.ok) return [];
        const d = await res.json();
        const raw = Array.isArray(d) ? d : (d?.world_names ?? d?.names ?? d?.files ?? []);
        return raw.map(x => String(x?.name ?? x)).filter(Boolean);
    } catch (_) { return []; }
}

/** 强制读磁盘（只用于「写完核对是否真的落盘」，不参与读改写）。 */
export async function worldInfoGetDisk(name) {
    const res = await postJson('/api/worldinfo/get', { name });
    const d = await res.json();
    return d?.entries ?? d?.data ?? d ?? {};
}

/**
 * 读世界书：优先走宿主内存缓存（`ctx.loadWorldInfo`），缓存里没有再读磁盘。
 *
 * 为什么必须同源（实测 SillyTavern 1.19.1）：
 *   `worldInfoCache = new StructuredCloneMap({ cloneOnGet: true, cloneOnSet: false })`
 *   → 每次 `get` 返回**深拷贝快照**，`set` 按引用存。宿主自己的保存未传 immediately 时
 *   只立刻改缓存、磁盘走防抖。所以：
 *   · 读磁盘 → 改 → 写，会拿一份比缓存旧的副本，把玩家刚在面板里的改动覆盖掉；
 *   · 世界书编辑器拿到的也是快照：面板开着时我们写进去的条目它看不到，而且玩家之后
 *     任何一次编辑都会用**面板那份旧快照**整体覆盖缓存与磁盘 —— 插件条目直接消失。
 *     表现就是「注入后看不到 / 时而有时而无」。
 * 因此：读改写一律走缓存（同一份最新状态），写完刷新编辑器让面板换成新快照，
 * 并在**每次发送前**再核对一次（见 pipeline_interceptor 的 onAfterCommands）。
 */
export async function worldInfoGet(name) {
    const host = await detectHost();
    const ctx = host.getContext?.() ?? {};
    if (typeof ctx.loadWorldInfo === 'function') {
        try {
            const d = await ctx.loadWorldInfo(name);
            if (d && typeof d === 'object') return d.entries ?? d.data ?? d ?? {};
        } catch (_) { /* 缓存读失败就落到磁盘 */ }
    }
    return worldInfoGetDisk(name);
}

export async function worldInfoEdit(name, entries) {
    await postJson('/api/worldinfo/edit', { name, data: { entries } });
}

/**
 * 保存世界书：优先走宿主自带的保存函数。
 * 官方 SillyTavern 1.19.1 的上下文直接提供 saveWorldInfo(name, data, immediately)，
 * 它会【立即写盘并刷新宿主的内存缓存】；直接调 HTTP 接口只写文件、不刷新缓存，
 * 正文 AI 会继续用旧缓存（第 12 轮排查出的「插件里看得见、正文 AI 看不到」）。
 *
 * 写回时沿用刚从缓存读出来的那份 data（只换 `data.entries`），保留文件里其它顶层字段；
 * 写完让编辑器重渲染一次（面板正开着这本时才动），把面板的旧快照换成含新条目的版本，
 * 否则玩家之后在面板里一次编辑就会用旧快照整体覆盖，插件条目被抹掉。
 *
 * @returns {Promise<'host-cache'|'http-only'>} 实际使用的通道
 */
export async function worldInfoSave(name, entries) {
    const host = await detectHost();
    const ctx = host.getContext?.() ?? {};
    if (typeof ctx.saveWorldInfo === 'function') {
        let data = null;
        try {
            if (typeof ctx.loadWorldInfo === 'function') data = await ctx.loadWorldInfo(name);
        } catch (_) { data = null; }
        if (data && typeof data === 'object') {
            data.entries = entries;                       // 原位换 entries，保留 data 对象身份
            await ctx.saveWorldInfo(name, data, true);
        } else {
            await ctx.saveWorldInfo(name, { entries }, true);
        }
        try { ctx.reloadWorldInfoEditor?.(name, false); } catch (_) { /* 面板没开就算了 */ }
        return 'host-cache';
    }
    await worldInfoEdit(name, entries);
    return 'http-only';
}

/**
 * 列出当前角色卡世界书的全部条目（供设置页「功能与数据输入」勾选）。
 * 返回统一形状，标注酒馆蓝绿灯：constant=绿灯常驻 / 普通=蓝灯命中才发 /
 * disable=灰灯禁用。不修改任何条目。
 */
export async function listWorldbookEntries() {
    let name = getActiveWorldbookName();
    if (!name) {
        const list = await worldInfoList();
        if (list.length === 1) name = list[0];
    }
    if (!name) return { name: null, entries: [] };
    let raw;
    try { raw = await worldInfoGet(name); } catch (e) {
        return { name, entries: [], error: String(e?.message ?? e) };
    }
    const out = [];
    for (const k of Object.keys(raw ?? {})) {
        const e = raw[k];
        if (!e || typeof e !== 'object') continue;
        // 插件自己写的桥接条目不进候选：它只给正文 AI 看，也不是玩家的世界观数据
        if (isBridgeEntry(e, k)) continue;
        const uid = String(e.uid ?? k);
        const label = String(e.comment ?? (Array.isArray(e.key) ? e.key.join('/') : '') ?? uid);
        out.push({
            uid,
            name: label.trim() || uid,
            content: String(e.content ?? ''),
            constant: !!(e.constant ?? e.always_active),
            disable: !!e.disable,
            selective: !!e.selective,
            raw: e,
        });
    }
    return { name, entries: out };
}

/** 尝试打开宿主的世界书面板（不同版本 DOM 差异大，找不到时返回 false）。 */
export function tryOpenWorldbookPanel() {
    const sels = [
        '#world_info_button', '#wi-button', '[data-action="world-info"]',
        '#world_info', '.world_info_button', '#extensionsMenuButton',
    ];
    for (const s of sels) {
        let el = null;
        try { el = document.querySelector(s); } catch (_) { continue; }
        if (el) { try { el.click(); return true; } catch (_) { /* noop */ } }
    }
    return false;
}

/** 当前角色绑定的世界书名（多候选，兼容不同 ST 版本的数据形状）。 */
export function getActiveWorldbookName(boundOnly = false) {
    const ctx = hostCache?.getContext?.() ?? {};
    const ch = ctx.characters?.[ctx.characterId] ?? ctx.characters?.[String(ctx.characterId)] ?? null;
    const candidates = [
        ch?.data?.extensions?.world,
        ch?.data?.extensions?.world_info,
        ch?.data?.world,
        ...(boundOnly ? [] : [
            ctx.selected_world_info,
            globalThis.selected_world_info,
            ctx.worldInfoName,
        ]),
    ];
    for (const c of candidates) {
        if (typeof c === 'string' && c.trim()) return c.trim();
    }
    if (boundOnly) return null;
    // 兜底：世界书面板顶部下拉里当前选中的那本（玩家刚打开过它，多半就是他想写入的）
    try {
        const el = document.querySelector('#world_info');
        if (el && typeof el.value === 'string' && el.value.trim()) return el.value.trim();
    } catch (_) { /* noop */ }
    return null;
}

// ---------------------------------------------------------------------------
// 世界书「实发集」（§15）：候选 = 玩家勾选集；激活 = 宿主本轮真正注入的条目
//   实发 = 候选集 ∩ 激活集 ∩ ¬disable
// 勾选默认全选（selectedUids=null）；取消勾选 = 硬排除（无论蓝绿灯都不发）。
// 激活集来自 WORLD_INFO_ACTIVATED 事件；TT 上事件缺失时降级为「候选集 ∩ ¬disable」。
// ---------------------------------------------------------------------------

let selectedWorldbookUids = null;   // 旧版全任务统一勾选集（仅兼容旧调用，已不参与发送）
let activatedUids = null;           // null = 未拿到本轮激活集（降级）；Set<string> = 本轮激活
let worldbookDegraded = true;       // 诊断用：是否处于「无激活集」降级模式

/**
 * v1.5.2：世界书按任务分治（用户要求）。
 * 基础任务只做位置 / 地图维护，默认 0 条；地图生成与初始化筛选默认全部。
 * 每个任务三种模式：none（不加载）/ all（全部）/ pick（自定义 uid 列表）。
 */
const WB_MODES = ['none', 'all', 'pick'];
const DEFAULT_TASK_RULES = { daily: 'none', map: 'all', filter: 'all' };
let taskWorldbookRules = null;      // { daily:{mode,uids}, map:{...}, filter:{...} }

function normRule(v, dftMode) {
    if (!v || typeof v !== 'object') return { mode: dftMode, uids: [] };
    const mode = WB_MODES.indexOf(String(v.mode)) !== -1 ? String(v.mode) : dftMode;
    const uids = Array.isArray(v.uids) ? v.uids.map(String) : [];
    return { mode, uids };
}

export function setWorldbookRules(rules) {
    taskWorldbookRules = {};
    for (const k of Object.keys(DEFAULT_TASK_RULES)) {
        taskWorldbookRules[k] = normRule(rules?.[k], DEFAULT_TASK_RULES[k]);
    }
}

/** 某任务最终生效的世界书规则（供诊断 / UI 复用）。 */
export function getWorldbookRule(taskKey) {
    const k = String(taskKey ?? 'map');
    if (taskWorldbookRules && taskWorldbookRules[k]) return { ...taskWorldbookRules[k] };
    return { mode: DEFAULT_TASK_RULES[k] ?? 'all', uids: [] };
}

export function setSelectedWorldbookUids(uids) {
    selectedWorldbookUids = (uids && typeof uids.forEach === 'function' && uids.size !== undefined)
        ? new Set(Array.from(uids).map(String))
        : (Array.isArray(uids) ? new Set(uids.map(String)) : null);
}

/** 从 WORLD_INFO_ACTIVATED 的载荷里宽容地抽出条目 uid 集合。 */
function extractActivatedUids(payload) {
    const out = new Set();
    const list = Array.isArray(payload)
        ? payload
        : (Array.isArray(payload?.entries) ? payload.entries
            : (Array.isArray(payload?.activated) ? payload.activated : []));
    for (const e of list) {
        if (e == null) continue;
        if (typeof e === 'string' || typeof e === 'number') { out.add(String(e)); continue; }
        const uid = e.uid ?? e.entry?.uid ?? e.id ?? e.key;
        if (uid !== undefined && uid !== null) out.add(String(uid));
    }
    return out;
}

/** 订阅宿主本轮激活集。事件不可用时保持降级（worldbookDegraded=true）。 */
export function installWorldbookActivation(bus, eventTypes) {
    const name = eventTypes?.WORLD_INFO_ACTIVATED;
    if (!name || typeof bus?.on !== 'function') {
        console.info('[WOA][worldbook] 无 WORLD_INFO_ACTIVATED 事件，采用降级实发集');
        return false;
    }
    try {
        bus.on(name, (...args) => {
            // isDryRun=true 时不 emit；收到即视为本轮有效激活集。
            const set = extractActivatedUids(args?.[0] ?? args);
            if (set.size > 0) { activatedUids = set; worldbookDegraded = false; }
        });
        return true;
    } catch (e) {
        console.warn('[WOA][worldbook] 激活集订阅失败，采用降级', e);
        return false;
    }
}

export function getWorldbookFilterMode() {
    return { degraded: worldbookDegraded, hasSelected: !!selectedWorldbookUids, hasActivated: !!activatedUids };
}

/**
 * 把世界书「实发集」拼成给插件 AI 的文本。
 * 不截断：大角色卡的世界书一次可达数万字符，用户要求全文发送。
 * @param {'daily'|'map'|'filter'|string} taskKey 任务键：决定加载范围（v1.5.2）
 * 第二个参数保留只为兼容旧调用，已不再生效。
 */
export async function getActiveWorldbookText(taskKey = 'map') {
    const name = getActiveWorldbookName();
    const rule = getWorldbookRule(taskKey);
    const empty = { name, text: '', count: 0, degraded: worldbookDegraded, mode: rule.mode };
    if (!name) return empty;
    if (rule.mode === 'none') return empty;      // 该任务不加载世界书：0 读取、0 token
    const picked = rule.mode === 'pick' ? new Set(rule.uids) : null;
    try {
        const entries = await worldInfoGet(name);
        const parts = [];
        for (const k of Object.keys(entries ?? {})) {
            const e = entries[k];
            if (e?.disable) continue;                                  // 灰灯禁用：永不发
            if (isBridgeEntry(e, k)) continue;                         // 桥接协议只给正文 AI
            const uid = String(e?.uid ?? k);
            // 自定义集：只发勾选的条目（空集 = 一条都不发）
            if (picked && !picked.has(uid)) continue;
            // 激活集：有本轮激活数据时，蓝灯未触发 / 被预算筛掉的不发
            if (activatedUids && !activatedUids.has(uid)) continue;
            const title = String(e?.comment ?? e?.key?.join('/') ?? k);
            const body = String(e?.content ?? '');
            if (!body.trim()) continue;
            parts.push(`<WI_ENTRY name="${title}">\n${body}\n</WI_ENTRY>`);
        }
        return { name, text: parts.join('\n\n'), count: parts.length, degraded: worldbookDegraded, mode: rule.mode };
    } catch (e) {
        console.warn('[WOA] 世界书读取失败', e);
        return { ...empty, text: '' };
    }
}

// ---------------------------------------------------------------------------
// 聊天上下文 / DOM 工具
// ---------------------------------------------------------------------------

/** 当前聊天楼层数（回滚快照的锚点）。取不到时返回 0。 */
export function getChatLength() {
    const ctx = hostCache?.getContext?.() ?? {};
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    return chat.length;
}

/**
 * <前文剧情>：本轮【之前】的对话，统一形状（v6.0 外壳把 <前文剧情> 与
 * <本轮用户输入> 分成两个数据块，权重不同，必须分开给）。
 * - 最后一条用户消息就是「本轮输入」，它之前的内容才算前文剧情，绝不重复发；
 * - N 完全按设置页的「可见历史楼层」取值；0 = 不带历史（返回空数组），
 *   此时 <本轮用户输入> 仍然单独给（见 getLastUserInput / getUserInputFromRequest）；
 * - 每条消息全文发送，不截断；
 * - 去掉 MAP_SIGNAL 注释与插件自己写进用户消息的注入块。
 */
export function getHistoryContext(limit = 4) {
    const ctx = hostCache?.getContext?.() ?? {};
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    let lastUser = -1;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (chat[i]?.is_user) { lastUser = i; break; }
    }
    const end = lastUser === -1 ? chat.length : lastUser;
    const n = Math.floor(Number(limit));
    const take = Number.isFinite(n) && n > 0 ? n : 0;
    const tail = take > 0 ? chat.slice(Math.max(0, end - take), end) : [];
    return tail
        .filter(m => m && typeof m.mes === 'string' && !m.is_system)
        .map(m => ({
            role: m.is_user ? 'user' : 'assistant',
            name: String(m.name ?? ''),
            // 用户消息里的地图注入块对插件 AI 不算对话：剥掉，只留玩家原话
            mes: stripInjection(String(m.mes).replace(/<!--\s*(?:MAP|BATTLE)_SIGNAL:[\s\S]*?-->/g, '')).trim(),
        }));
}

/**
 * 本轮用户输入（v6.0 外壳的 {{user_input}}）：聊天记录里最后一条用户消息的原话。
 * 聊天记录里还取不到时（个别宿主时序不同），从本次请求的聊天数组里取。
 * 两处都已剥掉插件追加的注入块，只留玩家原话。
 */
export function getUserInputFromRequest(coreChat) {
    const fromRecord = getLastUserInput();
    if (fromRecord) return fromRecord;
    if (Array.isArray(coreChat)) {
        for (let i = coreChat.length - 1; i >= 0; i--) {
            const m = coreChat[i];
            if (isUserMsg(m) && typeof m.mes === 'string') return stripInjection(m.mes).trim();
        }
    }
    return '';
}

export function getLastUserInput() {
    const ctx = hostCache?.getContext?.() ?? {};
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    for (let i = chat.length - 1; i >= 0; i--) {
        if (chat[i]?.is_user && typeof chat[i].mes === 'string') return stripInjection(chat[i].mes).trim();
    }
    return '';
}

/**
 * 幂等键：swipe / regenerate 会重复触发拦截器，用 (chat长度 + 最后用户输入) 去重。
 * AFTER_COMMANDS 阶段本轮用户消息还没进 chat，调用方需把输入框原话传进来
 * （否则会取到上一轮输入）。
 */
export function getGenerationKey(inputOverride) {
    const ctx = hostCache?.getContext?.() ?? {};
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    const input = typeof inputOverride === 'string' ? inputOverride : getLastUserInput();
    return `k${chat.length}:${input.length}:${input.slice(0, 120)}`;
}

/** 最近一条 AI 消息的正文（用于 MAP_SIGNAL 捕获与封闭建图的入口语境）。 */
export function getLastCharacterMessage() {
    const ctx = hostCache?.getContext?.() ?? {};
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (m && !m.is_user && !m.is_system && typeof m.mes === 'string') {
            return { id: i, mes: m.mes, name: String(m.name ?? ''), sendDate: m.send_date ?? null };
        }
    }
    return null;
}

/** 按楼层下标找聊天 DOM（SillyTavern 的 .mes 上有 mesid；虚拟化未渲染时返回 null）。 */
export function getMessageElementById(messageId) {
    const id = Number(messageId);
    if (!Number.isInteger(id) || id < 0) return null;
    try {
        const list = document.querySelectorAll('#chat .mes');
        for (let i = 0; i < list.length; i++) {
            const raw = list[i].getAttribute?.('mesid');
            if (raw != null && raw !== '' && Number(raw) === id) return list[i];
        }
    } catch (_) { /* noop */ }
    return null;
}

/**
 * 原始楼层（不剥任何东西）：变量门闸要读 MVU 写进楼层的 variables。
 * MVU 的写入落点（MagVarUpdate bundle 核对）：chat[id].variables[swipe_id].stat_data。
 * @param {number} messageId 楼层下标
 * @returns {{id:number, mes:string, swipe_id:number, variables:object|null}|null}
 */
export function getRawMessage(messageId) {
    const ctx = hostCache?.getContext?.() ?? {};
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    if (!Number.isInteger(messageId) || messageId < 0 || messageId >= chat.length) return null;
    const m = chat[messageId];
    if (!m) return null;
    const swipe = Number.isInteger(m.swipe_id) ? m.swipe_id : 0;
    const vars = m.variables && typeof m.variables === 'object' ? m.variables : null;
    return {
        id: messageId,
        mes: typeof m.mes === 'string' ? m.mes : '',
        swipe_id: swipe,
        variables: vars ? (vars[swipe] ?? null) : null,
    };
}

/** 聊天里是否存在 MVU 变量（任意楼层的 variables[swipe].stat_data）。 */
export function hasMvuVariables() {
    const ctx = hostCache?.getContext?.() ?? {};
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        const vars = m?.variables;
        if (!vars || typeof vars !== 'object') continue;
        const swipe = Number.isInteger(m.swipe_id) ? m.swipe_id : 0;
        const v = vars[swipe];
        if (v && typeof v === 'object' && v.stat_data) return true;
    }
    return false;
}

/** 当前聊天 id（切聊天后用它作废上一轮的维护触发）。取不到时返回空串。 */
export function getChatId() {
    const ctx = hostCache?.getContext?.() ?? {};
    return String(ctx.chatId ?? ctx.chat_metadata?.chat_id ?? ctx.chat_metadata?.chatId ?? '');
}

/** 一条消息是否可用作「本轮正文」：非用户、非系统、有文本。 */
function asAssistantReply(m, i) {
    if (!m || m.is_user || m.is_system || typeof m.mes !== 'string') return null;
    const text = stripInjection(m.mes.replace(/<!--\s*(?:MAP|BATTLE)_SIGNAL:[\s\S]*?-->/g, '')).trim();
    if (!text) return null;
    return { index: Number.isInteger(i) ? i : -1, text };
}

/**
 * 本轮正文（快速模式的维护依据）：最后一条 assistant 消息的纯文本。
 * 剥掉本插件写进消息的注入块与 MAP_SIGNAL 注释——维护任务看的是叙事本身。
 * @param {number|null} messageId 已知楼层时按 id 精确取（MESSAGE_RECEIVED 会给）
 * @returns {{index:number, text:string}|null}
 */
export function readAssistantReply(messageId = null) {
    const ctx = hostCache?.getContext?.() ?? {};
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    if (Number.isInteger(messageId) && messageId >= 0) {
        const hit = asAssistantReply(chat[messageId], messageId);
        if (hit) return hit;
    }
    for (let i = chat.length - 1; i >= 0; i--) {
        const hit = asAssistantReply(chat[i], i);
        if (hit) return hit;
    }
    // 宿主没暴露 chat 数组（个别安卓 WebView 分支）：从 DOM 兜底读最后一条 AI 正文。
    // 正则规则只隐藏注入块，正文本身仍在 .mes_text 里。
    try {
        const el = getLastCharacterMessageElement();
        const body = el?.querySelector?.('.mes_text') ?? el;
        const text = stripInjection(String(body?.innerText ?? el?.innerText ?? '')).trim();
        if (text) return { index: Number(el?.getAttribute?.('mesid') ?? -1), text, fromDom: true };
    } catch (_) { /* noop */ }
    return null;
}

/** 最后一条用户消息（手动校准的语义锚点）：剥掉注入块后的玩家原话。 */
export function getLastUserMessage() {
    const ctx = hostCache?.getContext?.() ?? {};
    const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (m && m.is_user && typeof m.mes === 'string') {
            return { index: i, text: stripInjection(m.mes).trim() };
        }
    }
    return null;
}

/**
 * 读宿主里实际存在的扩展提示位（诊断用：验证「状态块真的写进去了」）。
 * 返回 null 表示宿主没这个键；length=0 表示写了个空串（等价于清除）。
 */
export function readPromptSlot(key) {
    const ctx = hostCache?.getContext?.() ?? {};
    const slots = ctx.extensionPrompts;
    const p = slots && typeof slots === 'object' ? slots[String(key)] : null;
    if (!p) return null;
    return {
        length: String(p.value ?? '').length,
        position: Number(p.position),
        depth: Number(p.depth),
        role: Number(p.role),
    };
}

/** 找到最后一条 AI 消息的 DOM 节点（TT 有聊天虚拟化，取可见的最后一条即可）。 */
export function getLastCharacterMessageElement() {
    const list = document.querySelectorAll('#chat .mes, #chat .mes[is_user="false"]');
    for (let i = list.length - 1; i >= 0; i--) {
        const el = list[i];
        if (!el.classList.contains('mesUser') && el.getAttribute('is_user') !== 'true' &&
            el.getAttribute('is_system') !== 'true' && !el.classList.contains('mesSystem')) {
            return el;
        }
    }
    return null;
}

/**
 * 把文本填入输入框并触发发送（路牌 / 交战牌 / 战报自动回灌共用）。
 *
 * 关于按钮 id（1.19 实机核对）：
 *   官方 1.19 的发送按钮是 **#send_but**（public/index.html:8122），
 *   而旧代码找的是 #send_butoon / #send_button / #option_send —— 三个都不存在，
 *   于是一直退化成「模拟回车」。
 *   而回车这条路在 1.19 有两道硬门槛（script.js: RossAscends-mods.js:999-1004）：
 *     ① 必须 document.activeElement === #send_textarea（旧代码没 focus，必失败）
 *     ② 必须 shouldSendOnEnter()：移动端 AUTO 模式返回 false，回车是换行
 *   结果就是手机上「点路牌/交战牌没反应」，桌面上也时灵时不灵。
 *
 * 现在的顺序：真实按钮 → 旧版按钮 → 聚焦后回车（只作最后兜底）。
 * 未连接 API 时直接返回 false（#send_form.no-connection），让调用方保留队列、
 * 给出可读提示，而不是假装发出去了。
 *
 * @returns {boolean} 是否已把发送动作交出去（不代表宿主一定接受）
 */
export function sendUserMessage(text) {
    let area = null;
    try { area = document.querySelector(SEND_AREA_SELECTOR); } catch (_) { area = null; }
    if (!area) return false;

    // 没连 API 时点发送只会弹错误提示，消息根本不会入列 → 如实返回失败
    try {
        const form = document.querySelector('#send_form');
        if (form && form.classList && form.classList.contains('no-connection')) return false;
    } catch (_) { /* noop */ }

    area.value = String(text);
    try { area.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) { /* noop */ }

    const btn = document.querySelector('#send_but')
        || document.querySelector('#send_button')
        || document.querySelector('#send_butoon')
        || document.querySelector('#option_send');
    if (btn) {
        try { btn.click(); return true; } catch (_) { /* 落到回车兜底 */ }
    }

    // 兜底：必须先聚焦，酒馆只认 activeElement 上的 Enter；移动端默认回车是换行
    try {
        if (typeof area.focus === 'function') area.focus();
        area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return true;
    } catch (_) { return false; }
}

export const PROMPT_CONSTANTS = { PROMPT_TYPES, PROMPT_ROLES };

export default {
    EVENT_TYPES,
    NON_ADVANCING_TYPES,
    detectHost,
    getHost,
    waitForHostReady,
    setPrompt,
    clearPrompt,
    clearAllPrompts,
    installSignalCommentHook,
    worldInfoList,
    worldInfoGet,
    worldInfoEdit,
    worldInfoSave,
    WOA_BRIDGE_NAME,
    WOA_BRIDGE_UID,
    WOA_COMBAT_PROMPT_KEY,
    WOA_ITEM_PROMPT_KEY,
    WOA_CRAFT_PROMPT_KEY,
    listWorldbookEntries,
    tryOpenWorldbookPanel,
    getActiveWorldbookName,
    getActiveWorldbookText,
    setSelectedWorldbookUids,
    setWorldbookRules,
    getWorldbookRule,
    installWorldbookActivation,
    getWorldbookFilterMode,
    getChatLength,
    getHistoryContext,
    getUserInputFromRequest,
    getLastUserInput,
    getGenerationKey,
    getLastCharacterMessage,
    getMessageElementById,
    getLastCharacterMessageElement,
    readAssistantReply,
    getLastUserMessage,
    getChatId,
    readPromptSlot,
    sendUserMessage,
    readSendTextarea,
    hasSendTextareaInput,
    isHostGenerating,
    injectIntoUserTurn,
    injectIntoPromptArray,
    PROMPT_CONSTANTS,
};
