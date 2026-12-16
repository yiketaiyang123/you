/**
 * core/task_settings.js — 设置页 v0.4 的真实数据契约
 * ============================================================================
 * 让原型里那些输入框不再是「假动作」：
 *  - API 预设池 / 任务调用分配 → resolveSettingsForTask() 真正决定每个任务用哪套 API；
 *  - 可见历史楼层 / 正文标签排除与摘取 → taskConfig 真正作用于拼给插件 AI 的文本；
 *  - 破限头部 / 附加设定 → 沿用已有 customPrompts，不重复造字段。
 *
 * 兼容性红线：
 *  - 未配置任何预设时 resolveSettingsForTask 必须 **原样返回同一个对象**（===），
 *    保证 v4.0 管线行为零变化、selftest 断言不受影响。
 *  - applyTagFilters 必须保留 MAP_SIGNAL 注释（v4.0 要求地图任务拿到原始正文）；
 *    摘取标签找不到时回落整段正文，避免「配了标签反而把正文清空」。
 *  - 不用 Array.at / Object.hasOwn / toSorted / structuredClone。
 */
import { DEFAULT_SETTINGS, DEFAULT_TIMEOUT_MS, LEGACY_TIMEOUT_MS } from './api_client.js';

export const TASK_LABEL = Object.freeze({
    filter: '世界助手分析筛选任务',
    daily: '世界助手基础任务',
    map: '地图与空间探索任务',
});

/** 设置页新增字段的默认值（合并进 DEFAULT_SETTINGS 的语义，不改旧字段）。 */
export const UI_DEFAULTS = Object.freeze({
    initialized: false,          // 首次引导是否完成（只弹一次）
    takeoverActive: false,       // 本聊天是否已应用冲突条目接管；只有它为 true 才允许静态协议注入
    itemProtocolActive: false,   // 物品/技能静态协议是否允许生效（接管完成 + 玩家单独打开）
    craftProtocolActive: false,  // 生产制作静态协议是否允许生效（与物品分开）
    apiPresets: [],              // [{id,name,baseUrl,apiKey,model,timeoutMs,channel,proxyTemplate}]
    taskRoutes: { daily: '', map: '', filter: '', storage: '' },
    bridgeText: '',              // 玩家自定义桥接协议正文；空 = 用 buildBridgePrompt() 默认
    bridgeMode: 'prompt',        // 桥接注入方式：prompt=扩展提示位 | worldbook=角色卡世界书条目
    // v1.5.2：世界书按任务加载。none / all / pick(+uids)
    worldbookByTask: {
        daily: { mode: 'none', uids: [] },
        map: { mode: 'all', uids: [] },
        filter: { mode: 'all', uids: [] },
    },
    regionMap: {                 // 地图页「区域地图」的底图（v1.4.1）
        style: 'parchment',      //   parchment 羊皮纸（西幻）/ ink 水墨（修仙武侠）/ online 联网真实地图（现代都市）
        tileTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',   // 仅 style=online 时用；{z} {x} {y}
        online: false,           //   旧字段，仅用于迁移，等价于 style==='online'
    },
    taskConfig: {
        daily: {
            historyLayers: 4,
            extractTags: '',
            excludeTags: 'thought,img,image,Plugin_Director_Guide',
        },
        map: {
            historyLayers: 1,
            extractTags: '',
            excludeTags: 'thought,img,image,Plugin_Director_Guide',
        },
    },
});

function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }

/** 深合并 UI 字段，容忍旧版本备份缺字段 / 字段类型被改坏。 */
export function normalizeUiSettings(raw) {
    const s = isObj(raw) ? { ...DEFAULT_SETTINGS, ...raw } : { ...DEFAULT_SETTINGS };
    s.apiPresets = Array.isArray(raw?.apiPresets)
        ? raw.apiPresets.filter(isObj).map(p => ({
            id: String(p.id ?? ''), name: String(p.name ?? '未命名预设'),
            baseUrl: String(p.baseUrl ?? ''), apiKey: String(p.apiKey ?? ''),
            model: String(p.model ?? ''),
            timeoutMs: normTimeout(p.timeoutMs),
            channel: String(p.channel ?? 'auto'),
            proxyTemplate: String(p.proxyTemplate ?? ''),
        }))
        : [];
    const r = isObj(raw?.taskRoutes) ? raw.taskRoutes : {};
    s.taskRoutes = {
        daily: String(r.daily ?? ''), map: String(r.map ?? ''),
        filter: String(r.filter ?? ''), storage: String(r.storage ?? ''),
    };
    s.bridgeText = String(raw?.bridgeText ?? '');
    // v1.4.2：桥接协议默认改为「角色卡世界书条目」——玩家能在世界书面板里看到并自行
    // 调整。老配置存的是上一版的默认 'prompt'（玩家几乎不会主动去改），这里做一次性
    // 迁移；之后玩家显式选过（bridgePrefSet=true）就尊重他的选择。
    const prefSet = raw?.bridgePrefSet === true;
    s.bridgeMode = raw?.bridgeMode === 'worldbook'
        ? 'worldbook'
        : (raw?.bridgeMode === 'prompt' && prefSet ? 'prompt' : 'worldbook');
    s.bridgePrefSet = prefSet || raw?.bridgeMode === 'worldbook';
    // 旧配置没有这些字段 → 默认不生效；旧版单开关为 true 时迁移成两条都开。
    const legacyProtocol = raw?.itemProtocolActive === true;
    s.takeoverActive = raw?.takeoverActive === true
        || (raw?.takeoverActive === undefined && legacyProtocol);
    s.itemProtocolActive = raw?.itemProtocolActive === true;
    s.craftProtocolActive = raw?.craftProtocolActive === undefined
        ? legacyProtocol
        : raw?.craftProtocolActive === true;
    // 注入块显示开关：默认开（关闭后仍照常发送，只是聊天界面会露出注入文本）
    s.hideInjection = raw?.hideInjection !== false;
    // v1.5.2：世界书按任务加载。默认基础任务不加载（它只做位置与地图维护），
    // 地图生成与开局筛选加载全部。旧版 worldbookSelectedUids 是「三任务共用一份勾选」，
    // 这里是显式数组（玩家真的挑过）就迁成 pick；null/缺省则用新默认，不等同于「全不选」。
    const wbt = isObj(raw?.worldbookByTask) ? raw.worldbookByTask : null;
    const legacy = raw?.worldbookSelectedUids;
    const mkWB = (key, dft) => {
        const v = wbt?.[key];
        if (isObj(v)) {
            const mode = ['none', 'all', 'pick'].indexOf(String(v.mode)) !== -1 ? String(v.mode) : dft;
            const uids = Array.isArray(v.uids) ? v.uids.map(String) : [];
            return { mode: mode === 'pick' && !uids.length ? 'none' : mode, uids: mode === 'pick' ? uids : [] };
        }
        if (Array.isArray(legacy)) {
            const uids = legacy.map(String);
            return { mode: uids.length ? 'pick' : 'none', uids };
        }
        return { mode: dft, uids: [] };
    };
    s.worldbookByTask = {
        daily: mkWB('daily', 'none'),
        map: mkWB('map', 'all'),
        filter: mkWB('filter', 'all'),
    };
    // v1.5.0 叙事节奏：默认快速（用户明确要求）；只有显式选 slow 才走前置简报。
    // 老配置没有这两个字段，直接落 fast，不做迁移提示。
    s.narrativeMode = raw?.narrativeMode === 'slow' ? 'slow' : 'fast';
    const fm = isObj(raw?.fastMode) ? raw.fastMode : {};
    const tmo = Number(fm.timeoutMs);
    const dep = Number(fm.stageDepth);
    const vg = Number(fm.varGateTimeoutMs);
    s.fastMode = {
        timeoutMs: Number.isFinite(tmo) ? Math.max(2000, Math.min(120000, tmo)) : 20000,
        stageDepth: Number.isFinite(dep) ? Math.max(0, Math.min(20, Math.floor(dep))) : 1,
        // v2.23：轮次链等 MVU 变量更新完的上限（超时放行，绝不卡死）
        varGateTimeoutMs: Number.isFinite(vg) ? Math.max(3000, Math.min(180000, vg)) : 45000,
    };
    const rm = isObj(raw?.regionMap) ? raw.regionMap : {};
    // 风格迁移：老配置只有 online 布尔。默认模板 = 用户没自己填过，说明只是吃了默认值，
    // 直接归到羊皮纸（现代地图对西幻 / 修仙太违和）；自己填过瓦片模板的才认作真要联网。
    const styleIds = ['parchment', 'ink', 'online'];
    const rawStyle = String(rm.style ?? '').trim();
    const tpl = String(rm.tileTemplate ?? '');
    const customTpl = !!tpl && tpl !== UI_DEFAULTS.regionMap.tileTemplate;
    const style = styleIds.indexOf(rawStyle) !== -1
        ? rawStyle
        : (rm.online === true && customTpl ? 'online' : 'parchment');
    s.regionMap = {
        style,
        online: style === 'online',
        tileTemplate: tpl || UI_DEFAULTS.regionMap.tileTemplate,
    };
    const c = isObj(raw?.taskConfig) ? raw.taskConfig : {};
    const mk = (v, d) => ({
        historyLayers: clampLayers(v?.historyLayers, d.historyLayers),
        extractTags: String(v?.extractTags ?? d.extractTags),
        excludeTags: String(v?.excludeTags ?? d.excludeTags),
    });
    s.taskConfig = {
        daily: mk(c.daily, UI_DEFAULTS.taskConfig.daily),
        map: mk(c.map, UI_DEFAULTS.taskConfig.map),
    };
    s.timeoutMs = normTimeout(raw ? raw.timeoutMs : DEFAULT_TIMEOUT_MS);
    s.initialized = !!raw?.initialized;
    // customPrompts 沿用入口已有的深度合并逻辑，这里只补最外层兜底
    if (!isObj(s.customPrompts)) s.customPrompts = { ...DEFAULT_SETTINGS.customPrompts };
    return s;
}

/**
 * 超时归一化：非法 / 缺失 → 5 分钟默认值；等于旧版默认值 30000 的视为「从未改过」，
 * 升级后自动改为 5 分钟（否则老存档会一直停在 30 秒）。
 */
function normTimeout(v) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_TIMEOUT_MS;
    if (n === LEGACY_TIMEOUT_MS) return DEFAULT_TIMEOUT_MS;
    return n;
}

function clampLayers(v, dft) {
    const n = Number(v);
    if (!Number.isFinite(n)) return dft;
    return Math.max(0, Math.min(12, Math.round(n)));
}

export function newPresetId() {
    return 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

function presetById(list, id) {
    for (const x of list) { if (x.id === id) return x; }
    return null;
}

/**
 * 某任务最终使用哪个预设（不含「全局默认连接」这一层）。
 *  - 已分配预设且预设存在 → 该预设；
 *  - 未分配，且玩家从未填过全局接口地址 → 沿用预设池第一个
 *    （全新安装只建了一个 API 时，所有任务自然都走它，不必再逐个分配）；
 *  - 其余 → null（走全局默认连接）。
 */
function effectivePreset(settings, taskKey) {
    const list = Array.isArray(settings?.apiPresets) ? settings.apiPresets.filter(isObj) : [];
    if (!list.length) return null;
    const id = settings.taskRoutes?.[taskKey];
    const routed = id ? presetById(list, id) : null;
    if (routed) return routed;
    if (!String(settings.baseUrl ?? '').trim()) return list[0];
    return null;
}

/**
 * 按任务取实际生效的连接配置。
 * @returns 无预设可用 / 走全局默认连接时 **原样返回 settings 本身**（严格 ===）。
 */
export function resolveSettingsForTask(settings, taskKey) {
    if (!isObj(settings) || !Array.isArray(settings.apiPresets) || !settings.apiPresets.length) return settings;
    const p = effectivePreset(settings, taskKey);
    if (!p || !p.baseUrl) return settings;
    const eff = applyPreset(settings, p);
    return eff;
}

function applyPreset(settings, p) {
    return {
        ...settings,
        baseUrl: p.baseUrl,
        apiKey: p.apiKey || settings.apiKey,
        model: p.model || settings.model,
        channel: p.channel || settings.channel,
        proxyTemplate: p.proxyTemplate || settings.proxyTemplate,
        timeoutMs: Number(p.timeoutMs) || settings.timeoutMs,
    };
}

/** 'a,b, c' → ['a','b','c']，过滤非法标签名（防止拼进正则）。 */
export function splitTags(text) {
    return String(text ?? '')
        .split(/[,，\s]+/)
        .map(t => t.trim().replace(/^<|>$/g, ''))
        .filter(t => /^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(t));
}

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/**
 * 正文标签排除与摘取。
 *  - 先抽出所有 MAP_SIGNAL 注释（含多行），过滤后原样拼回结尾 —— 零污染边界 + v4.0 信号不能丢。
 *  - extract 为空 → 不摘取，读整段正文（安全默认）。
 *  - extract 命中 → 只拼接命中标签的内容；一个都没命中 → 回落整段正文，避免正文被清空。
 *  - exclude → 逐个剔除成对标签内容（含自闭合标签）。
 */
export function applyTagFilters(text, cfg = {}) {
    const original = String(text ?? '');
    const signals = original.match(/<!--\s*MAP_SIGNAL:[\s\S]*?-->/g) || [];
    // MAP_SIGNAL 要原样拼回结尾（地图任务需要它）；BATTLE_SIGNAL 不需要，
    // 直接扔掉 —— 把战斗信号喂给地图任务只会让它困惑。
    let body = original
        .replace(/<!--\s*MAP_SIGNAL:[\s\S]*?-->/g, '')
        .replace(/<!--\s*BATTLE_SIGNAL:[\s\S]*?-->/g, '');

    const extract = splitTags(cfg?.extractTags);
    if (extract.length) {
        const parts = [];
        for (const tag of extract) {
            const re = new RegExp('<' + escapeRe(tag) + '\\b[^>]*>([\\s\\S]*?)<\\/' + escapeRe(tag) + '\\s*>', 'gi');
            let m = null;
            while ((m = re.exec(body)) !== null) parts.push(m[1]);
        }
        if (parts.length) body = parts.join('\n');
    }
    const exclude = splitTags(cfg?.excludeTags);
    for (const tag of exclude) {
        const paired = new RegExp('<' + escapeRe(tag) + '\\b[^>]*>[\\s\\S]*?<\\/' + escapeRe(tag) + '\\s*>', 'gi');
        body = body.replace(paired, '');
        const selfClose = new RegExp('<' + escapeRe(tag) + '\\b[^>]*\\/?>', 'gi');
        body = body.replace(selfClose, '');
    }
    body = body.trim();
    if (signals.length) body = (body ? body + '\n' : '') + signals[signals.length - 1];
    return body;
}

/** 供设置页显示：某任务当前实际用哪个预设。 */
export function routeDisplay(settings, taskKey) {
    const id = settings?.taskRoutes?.[taskKey];
    const list = Array.isArray(settings?.apiPresets) ? settings.apiPresets : [];
    if (id) {
        const p = presetById(list, id);
        return p ? (p.name || '未命名预设') : '默认配置（原预设已删除）';
    }
    if (!list.length) return '默认配置';
    if (!String(settings?.baseUrl ?? '').trim()) {
        return '默认配置 · 沿用「' + (list[0].name || '未命名预设') + '」';
    }
    return '默认配置';
}

/** 实际生效预设对象（设置页展示 / 诊断用）；走全局默认连接时返回 null。 */
export function effectivePresetFor(settings, taskKey) {
    return effectivePreset(settings, taskKey);
}

export default {
    TASK_LABEL, UI_DEFAULTS, normalizeUiSettings, newPresetId,
    resolveSettingsForTask, effectivePresetFor, splitTags, applyTagFilters, routeDisplay,
};
