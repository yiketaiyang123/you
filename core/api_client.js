/**
 * core/api_client.js — 插件独立 AI 客户端（OpenAI 兼容 + 双通道）
 * ============================================================================
 * 目标端点：OpenAI 兼容的 /chat/completions。已验证的典型来源：
 *   - 火山引擎方舟：https://ark.cn-beijing.volces.com/api/v3
 *   - 「大肥鱼」等第三方中转：用户自填 baseUrl
 * 与主聊天 AI 完全解耦（独立 URL / Key / Model）。
 *
 * 双通道（用户确认的「双端」方案）：
 *   direct : 浏览器/WebView 直连第三方端点。可能被 CORS 拦。
 *   proxy  : 走宿主服务端代理。
 *            - TauriTavern：/proxy/<URL>（HostContract §4.3 明确为上游 CORS 代理，
 *              同源路径会被 fetch 拦截器接管；目标来源首次使用会弹原生授权对话框）。
 *            - 官方 SillyTavern：/api/proxy?url=<encoded>（需 enableCorsProxy 或等价代理），
 *              模板可在设置里覆盖；testConnection 会依次探测候选项。
 *   auto   : TT 优先 proxy、ST 优先 direct；失败自动切换，并记住上次成功通道。
 *
 * 失败必须能区分四类（测试连接按钮的验收要求）：network / auth(401) / cors / not_json，
 * 另含 timeout / rate_limit / http / config / schema。
 *
 * 兼容性：不用 Array.at / Object.hasOwn / toSorted / structuredClone（Android 旧 WebView）。
 */

import { detectHost } from './st_adapter.js';

/**
 * 请求超时默认值：5 分钟。
 * 大角色卡 + 不限长的输入下，插件 AI 一次生成可能很慢，30 秒会频繁误判为超时。
 * LEGACY_TIMEOUT_MS 是 v1.2.0 及以前的默认值，旧存档里等于它的视为「从未改过」，自动升级。
 */
export const DEFAULT_TIMEOUT_MS = 300000;
export const LEGACY_TIMEOUT_MS = 30000;

export const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    baseUrl: '',
    apiKey: '',
    model: '',
    temperature: 0.3,
    maxTokens: 8192,           // 输出长度上限：2048 会把 9 房间的地图 JSON 截断成非法 JSON
    jsonMode: false,
    prefillJson: false,         // 可选：以 assistant 预填充 "{" 引导纯 JSON（火山/中转对 response_format 支持不一时更稳）
    timeoutMs: DEFAULT_TIMEOUT_MS,
    channel: 'auto',            // auto | direct | proxy
    proxyTemplate: '',          // 留空 = 按宿主自动选择；可填 '/proxy/{url}' 等
    historyLayers: 4,           // 可见历史楼层数（0 = 不带历史），仅作用于世界助手基础任务
    // 功能开关集合：五个插槽默认全开（用户 2026-12-09：世界书过滤默认全开）。
    // 全关时基础任务短路（0 API）；地图维护只看 MAP_EXPLORE。
    modules: {
        MAP_EXPLORE: true,
        COMBAT_SYSTEM: true,
        ITEM_CRAFT: true,
        TASK_ECONOMY: true,
        UI_STATUS: true,
    },
    // 静态物品/技能协议与生产协议的生效闸门：必须先在设置里完成冲突条目接管。
    // 两条独立开关；只开模块但没接管时不注入，避免和卡内旧规则同时生效。
    takeoverActive: false,
    itemProtocolActive: false,
    craftProtocolActive: false,
    // 战报自动回灌：收战后由插件替你发一条最短消息，战报贴在它后面交给正文 AI。
    // 关掉后回落为「战报贴在你下一条消息后」。以下三种情况即使开着也不会发：
    // 宿主正在生成、输入框里已有你打的字、距上次自动发送不足 3 秒。
    combatAutoReport: true,
    // 世界书勾选集：null = 默认全选；数组 = 玩家勾选的 uid（旧版全任务共用，v1.5.2 起不再参与发送）
    worldbookSelectedUids: null,
    // v1.5.2：按任务决定加载哪些世界书条目
    //   mode: none 不加载 / all 全部 / pick 只用 uids 里勾选的条目
    worldbookByTask: {
        daily: { mode: 'none', uids: [] },   // 基础任务（位置与地图维护）默认不加载，省 token
        map: { mode: 'all', uids: [] },      // 地图生成需要完整设定
        filter: { mode: 'all', uids: [] },   // 开局识别规则条目需要完整设定
    },
    // 破限头部 / 附加设定：按任务独立，v4.0 提示词的拼接锚点
    customPrompts: {
        daily: { jailbreak: '', additional: '' },   // 世界助手基础任务
        map: { jailbreak: '', additional: '' },     // 地图与空间探索任务
        bridge: { jailbreak: '', additional: '' },  // 地图与空间探索 · 桥接协议
    },
    // v1.2.0 设置页 v0.4：以下字段由 core/task_settings.js 归一化并真实生效。
    initialized: false,         // 首次引导只弹一次
    apiPresets: [],             // API 预设池
    taskRoutes: { daily: '', map: '', filter: '', storage: '' },
    bridgeText: '',             // 玩家编辑后的桥接协议正文（空 = 用默认模板）
    // 只有玩家在协议编辑窗里明确点过「保存」，bridgeText 才被当作编辑稿生效。
    // 旧版本没有这个标记，遗留的 bridgeText 可能是「旧的内置稿」——启动时会迁移到
    // bridgeTextLegacy 并清空，避免手机端永远停在旧协议（见 index.js 启动迁移）。
    bridgeTextCustom: false,
    bridgeTextLegacy: '',        // 迁移出来的旧稿，保留以便玩家一键找回
    bridgeMode: 'worldbook',    // 桥接注入方式：worldbook=角色卡世界书条目（默认，玩家可搜可见）| prompt=扩展提示位
    hideInjection: true,        // 聊天界面隐藏注入块（只改显示；借助宿主正则扩展的 markdownOnly 规则）
    // v1.5.0 叙事节奏：fast = 正文先写、插件 AI 事后维护（默认，玩家只等一次）；
    //                slow = 插件 AI 前置出简报再写正文（v1.4.3 行为）
    narrativeMode: 'fast',
    fastMode: {
        timeoutMs: 20000,       // 阻塞下一轮的等待上限；超时用旧状态放行
        stageDepth: 1,          // 常驻状态块插在倒数第 N 条之前（IN_CHAT depth）
    },
    taskConfig: {
        daily: { historyLayers: 4, extractTags: '', excludeTags: 'thought,img,image,Plugin_Director_Guide' },
        map: { historyLayers: 1, extractTags: '', excludeTags: 'thought,img,image,Plugin_Director_Guide' },
    },
    _lastChannel: '',
});

/** 官方 ST 的 CORS 代理端点候选（版本差异大，逐个探测）。 */
export const ST_PROXY_CANDIDATES = Object.freeze([
    '/api/proxy?url={url}',
    '/proxy?url={url}',
    '/api/proxy/{url}',
]);

const RETRY_HINT = '上一次输出不是合法的单一 JSON 对象。请严格只输出一个可被 JSON.parse() 直接解析的 JSON 对象，不要 Markdown 围栏、不要解释文字、不要尾随逗号。';

export class ApiError extends Error {
    constructor(kind, message, detail = null) {
        super(message);
        this.name = 'ApiError';
        this.kind = kind;
        this.detail = detail;
    }
}

export function normalizeBaseUrl(raw) {
    let s = String(raw ?? '').trim();
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    s = s.replace(/\/+$/, '');
    // 用户可能直接粘了完整 /chat/completions 地址
    s = s.replace(/\/chat\/completions\/?$/i, '');
    // 兼容已带 /v1 的写法
    return s;
}

export function buildEndpoint(baseUrl) {
    const base = normalizeBaseUrl(baseUrl);
    return base ? base + '/chat/completions' : '';
}

function applyTemplate(tpl, endpoint, encode) {
    return String(tpl).replace('{url}', encode ? encodeURIComponent(endpoint) : endpoint);
}

function resolveProxyTemplate(host, settings) {
    if (settings.proxyTemplate) return settings.proxyTemplate;
    return host.isTT ? '/proxy/{url}' : ST_PROXY_CANDIDATES[0];
}

/** 构造某通道的 { url, encode }。TT 用直接拼接（HostContract 明确支持且保留查询串）。 */
function channelPlan(host, settings, channel, endpoint, tplOverride) {
    if (channel === 'direct') return { url: endpoint, isProxy: false };
    const tpl = tplOverride ?? resolveProxyTemplate(host, settings);
    const encode = tpl.indexOf('?url={url}') !== -1 || tpl.indexOf('&url={url}') !== -1;
    return { url: applyTemplate(tpl, endpoint, encode), isProxy: true, tpl };
}

function baseHeaders(settings) {
    const h = { 'Content-Type': 'application/json' };
    const key = String(settings.apiKey ?? '').trim();
    if (key) h['Authorization'] = 'Bearer ' + key;
    return h;
}

function buildBody(settings, messages) {
    const body = {
        model: String(settings.model ?? '').trim(),
        messages,
        temperature: Number(settings.temperature ?? 0.3),
        max_tokens: Number(settings.maxTokens) || DEFAULT_SETTINGS.maxTokens,
        stream: false,
    };
    // 火山方舟 / 多数中转支持；少数端点不支持，故默认关闭并允许一键开启
    if (settings.jsonMode) body.response_format = { type: 'json_object' };
    return body;
}

function classifyHttp(status, text) {
    if (status === 401 || status === 403) {
        return new ApiError('auth', `API 密钥无效或无权限 (HTTP ${status})`, text.slice(0, 500));
    }
    if (status === 429) return new ApiError('rate_limit', '请求过于频繁 (HTTP 429)', text.slice(0, 500));
    return new ApiError('http', `端点返回 HTTP ${status}`, text.slice(0, 500));
}

async function fetchWithTimeout(url, options, timeoutMs) {
    let controller = null;
    let timer = null;
    try {
        if (typeof AbortController !== 'undefined') {
            controller = new AbortController();
            options.signal = controller.signal;
            timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
        }
        const res = await fetch(url, options);
        const text = await res.text();
        return { res, text };
    } catch (e) {
        if (e?.name === 'AbortError') throw new ApiError('timeout', `请求超时（${timeoutMs}ms）`);
        throw e;
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/** 把底层 fetch 异常归类；CORS 在浏览器里表现为 TypeError: Failed to fetch。 */
function classifyFetchError(e, channel, endpoint) {
    if (e instanceof ApiError) return e;
    const msg = String(e?.message ?? e ?? '');
    const isTypeError = e instanceof TypeError || /failed to fetch|networkerror|load failed|typeerror/i.test(msg);
    if (isTypeError) {
        if (channel === 'direct') {
            return new ApiError('cors', '直连失败：可能被 CORS 拦截或网络不可达。建议切换「宿主代理」通道；TT 首次使用代理目标时需确认授权弹窗。', msg);
        }
        return new ApiError('network', '代理通道请求失败：网络不可达、目标未授权或宿主未启用代理。', msg);
    }
    return new ApiError('network', '网络请求失败：' + msg, { endpoint, channel });
}

export function extractContent(data) {
    if (!data || typeof data !== 'object') return '';
    const msg = data.choices?.[0]?.message ?? data.choices?.[0] ?? null;
    let c = msg?.content ?? data.content ?? data.output_text ?? data.response ?? '';
    if (Array.isArray(c)) {
        c = c.map(part => (typeof part === 'string' ? part : (part?.text ?? ''))).join('\n');
    }
    return String(c ?? '');
}

/** 从可能带 Markdown 围栏 / 前后废话的文本里抠出单一 JSON 对象。 */
export function extractJson(raw) {
    // 先剥思考段：<thought> 里若出现花括号，下面的「取第一个 { 到最后一个 }」会把思考也算进去
    let t = stripThinking(String(raw ?? '')).trim();
    if (!t) throw new ApiError('not_json', '模型返回空内容（或只有未闭合的思考段）');
    t = t.replace(/^```(?:json|JSON)?\s*/m, '').replace(/```\s*$/m, '').trim();
    const start = t.indexOf('{');
    const end = t.lastIndexOf('}');
    if (start === -1 || end <= start) throw new ApiError('not_json', '模型返回内容中没有 JSON 对象', t.slice(0, 300));
    let candidate = t.slice(start, end + 1);
    // 修复逐级叠加（模型常同时犯两个毛病：尾逗号 + 字符串里写真实换行）
    const noTrailing = candidate.replace(/,\s*([}\]])/g, '$1');           // 去尾随逗号
    const escaped = escapeRawNewlines(noTrailing);                          // 字符串内的真实换行转义成 \n
    const attempts = [
        candidate,
        noTrailing,
        escaped,
        escaped.replace(/[\u0000-\u001F]+/g, ' '),                       // 去其余裸控制字符
    ];
    let lastErr = null;
    for (const c of attempts) {
        try { return JSON.parse(c); } catch (e) { lastErr = e; }
    }
    throw new ApiError('not_json', 'JSON 解析失败：' + String(lastErr?.message ?? ''), candidate.slice(0, 400));
}

/**
 * 单次 chat 调用（含通道自动切换）。
 * @returns {{data:object, channel:string, latencyMs:number, raw:string, httpStatus:number}}
 */
export async function chat(messages, settings, opts = {}) {
    const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
    if (!s.enabled) throw new ApiError('config', '插件未启用');
    const endpoint = buildEndpoint(s.baseUrl);
    if (!endpoint) throw new ApiError('config', '未配置 API 地址（baseUrl）');
    if (!String(s.model).trim()) throw new ApiError('config', '未配置模型名称（model）');

    const host = await detectHost();
    const mode = String(s.channel || 'auto');
    let order;
    if (mode === 'direct') order = ['direct'];
    else if (mode === 'proxy') order = ['proxy'];
    else order = host.isTT ? ['proxy', 'direct'] : ['direct', 'proxy'];
    // 记住上次成功通道，避免每轮都先试失败的那条
    if (mode === 'auto' && s._lastChannel && order.indexOf(s._lastChannel) > 0) {
        order = [s._lastChannel].concat(order.filter(c => c !== s._lastChannel));
    }

    const body = buildBody(s, messages);
    const errors = [];
    for (const channel of order) {
        // 官方 ST 的代理端点存在版本差异：auto/未自定义模板时逐个探测候选
        const tpls = (channel === 'proxy' && !host.isTT && !s.proxyTemplate)
            ? ST_PROXY_CANDIDATES
            : [null];
        for (const tpl of tpls) {
            const plan = channelPlan(host, s, channel, endpoint, tpl);
            const t0 = Date.now();
            try {
                const { res, text } = await fetchWithTimeout(
                    plan.url,
                    { method: 'POST', headers: baseHeaders(s), body: JSON.stringify(body), cache: 'no-store' },
                    s.timeoutMs,
                );
                if (!res.ok) throw classifyHttp(res.status, text);
                let data;
                try { data = JSON.parse(text); } catch (_) {
                    throw new ApiError('not_json', '端点返回的不是合法 JSON（可能是 HTML 错误页或代理未启用）', text.slice(0, 400));
                }
                return {
                    data,
                    channel,
                    proxyTemplate: plan.tpl ?? null,
                    latencyMs: Date.now() - t0,
                    raw: text,
                    httpStatus: res.status,
                };
            } catch (e) {
                const err = classifyFetchError(e, channel, endpoint);
                err.channel = channel;
                errors.push(err);
                // auth/rate_limit/config 属于配置问题，换通道无用，直接抛出
                if (err.kind === 'auth' || err.kind === 'rate_limit' || err.kind === 'config') throw err;
            }
        }
    }
    const last = errors[errors.length - 1] ?? new ApiError('network', '所有通道均失败');
    last.attempts = errors.map(e => ({ kind: e.kind, message: e.message, channel: e.channel }));
    throw last;
}

/**
 * 请求并解析为 JSON 对象；解析失败时追加一条纠错 system 消息重试一次。
 * @returns {{data:object, channel:string, attempts:number, latencyMs:number}}
 */
export async function requestJson(messages, settings, opts = {}) {
    const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
    let msgs = Array.isArray(messages) ? messages.slice() : [];
    // 预填充 "{"：追加一条 assistant 前缀，多数 OpenAI 兼容端点会接着续写 JSON。
    // 解析时把 "{" 补回内容开头，保持 extractJson 的正常路径。
    const usePrefill = !!s.prefillJson && !opts.prefillDisabled;
    if (usePrefill) msgs = msgs.concat([{ role: 'assistant', content: '{', prefix: true }]);
    let lastErr = null;
    const maxAttempts = opts.retry === false ? 1 : 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        let r;
        try {
            r = await chat(msgs, settings, opts);
        } catch (e) {
            // network/cors/auth 类错误重试无意义，直接抛
            if (e.kind !== 'not_json' && e.kind !== 'http') throw e;
            lastErr = e;
            if (attempt >= maxAttempts) throw e;
            continue;
        }
        let content = extractContent(r.data);
        if (usePrefill && !String(content).trim().startsWith('{')) content = '{' + content;
        try {
            const parsed = extractJson(content);
            return { data: parsed, channel: r.channel, attempts: attempt, latencyMs: r.latencyMs };
        } catch (e) {
            lastErr = e;
            if (attempt >= maxAttempts) {
                e.attempts = attempt;
                e.channel = r.channel;
                throw e;
            }
            msgs = msgs.concat([{ role: 'system', content: RETRY_HINT }]);
        }
    }
    throw lastErr ?? new ApiError('not_json', '未知解析失败');
}

/**
 * 去掉模型常见的包装：Markdown 围栏、推理模型的思考段、首尾空白。
 * 思考段有两种写法：推理模型的 <think>…</think>，以及 v6.0 任务里要求「只在内部完成」的
 * <thought>…</thought>。成对出现整段剥掉；只有开头标签、没有闭合的，说明正文还没开始
 * （多半是输出被截断在思考里），按空内容处理，交给调用方重试。
 */
export function cleanModelText(raw) {
    const t = stripThinking(String(raw ?? ''));
    if (!t) return '';
    return t.replace(/^\s*```[a-zA-Z]*\s*\n?/m, '').replace(/\n?```\s*$/m, '').trim();
}

/** 去掉写进正文的思考段：<thought> / <think>，成对整段删，有头无尾按空内容处理。 */
export function stripThinking(raw) {
    const t = String(raw ?? '');
    if (/<\/(thought|think)>/i.test(t)) return t.replace(/<(thought|think)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
    if (/^\s*<(thought|think)\b/i.test(t)) return '';
    return t;
}

/**
 * 个别模型会在 JSON 字符串里写【真实换行】（简报是多行文本时最常见），
 * 严格 JSON 不允许。这里只把字符串内部的裸换行 / 回车 / 制表符转义成 \n \t，
 * 字符串外部（结构里的换行）原样保留。
 */
export function escapeRawNewlines(s) {
    let out = '';
    let inStr = false;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (inStr) {
            if (ch === '\\') { out += ch + (s[i + 1] ?? ''); i++; continue; }
            if (ch === '"') { inStr = false; out += ch; continue; }
            if (ch === '\n') { out += '\\n'; continue; }
            if (ch === '\r') { continue; }
            if (ch === '\t') { out += '\\t'; continue; }
            out += ch;
        } else {
            if (ch === '"') inStr = true;
            out += ch;
        }
    }
    return out;
}

/**
 * 拉取模型列表（OpenAI 兼容 GET /models）。
 * 设置页「新增 API」小窗里的「拉取模型」按钮接的是这个真实请求，不是假数据。
 * 复用与 chat() 相同的双通道探测；返回去重后的模型 id 数组。
 */
export async function fetchModels(settings) {
    const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
    const base = normalizeBaseUrl(s.baseUrl);
    if (!base) throw new ApiError('config', '请先填写接口地址');
    const host = await detectHost();
    const order = s.channel === 'direct' ? ['direct']
        : (s.channel === 'proxy' ? ['proxy'] : (host.isTT ? ['proxy', 'direct'] : ['direct', 'proxy']));
    const errors = [];
    for (const channel of order) {
        const plan = channelPlan(host, s, channel, base + '/models', null);
        try {
            const { res, text } = await fetchWithTimeout(
                plan.url,
                { method: 'GET', headers: baseHeaders(s), cache: 'no-store' },
                s.timeoutMs,
            );
            if (!res.ok) throw classifyHttp(res.status, text);
            let data;
            try { data = JSON.parse(text); } catch (_) {
                throw new ApiError('not_json', '模型列表返回的不是 JSON', text.slice(0, 300));
            }
            const rows = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : []);
            const seen = {};
            const out = [];
            for (const r of rows) {
                const id = String((typeof r === 'string') ? r : (r?.id ?? r?.name ?? ''));
                if (!id || seen[id]) continue;
                seen[id] = 1;
                out.push(id);
            }
            return { models: out.slice(0, 200), channel };
        } catch (e) {
            const err = classifyFetchError(e, channel, plan.url);
            if (err.kind === 'auth' || err.kind === 'rate_limit' || err.kind === 'config') throw err;
            errors.push(err);
        }
    }
    throw errors[errors.length - 1] ?? new ApiError('network', '所有通道均无法拉取模型列表');
}

/**
 * 连通性测试：明确区分 网络 / 401 / CORS / 非 JSON 四类失败。
 * 发送极简请求，要求模型返回 {"ok":true}；不做 JSON 重试（要如实暴露端点行为）。
 * 设置页小窗只向玩家提示「连接成功 / 连接失败」，详细分类仅进诊断。
 */
export async function testConnection(settings) {
    const t0 = Date.now();
    const messages = [
        { role: 'system', content: 'You are a connectivity probe. Reply with exactly one JSON object and nothing else.' },
        { role: 'user', content: 'Return {"ok":true} now.' },
    ];
    try {
        const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}), maxTokens: Math.min(128, Number(settings?.maxTokens) || 128) };
        const r = await chat(messages, s);
        const content = extractContent(r.data);
        let parsed = null;
        try { parsed = extractJson(content); } catch (_) { /* 下面如实报告 */ }
        const ok = !!(parsed && parsed.ok === true);
        return {
            ok,
            kind: ok ? 'ok' : 'not_json',
            message: ok
                ? `连接成功（${r.channel} 通道，${Date.now() - t0}ms，HTTP ${r.httpStatus}）`
                : '端点可连通，但模型未返回合法 JSON。请检查模型名是否支持 chat/completions，或开启「强制 JSON 输出」。',
            channel: r.channel,
            proxyTemplate: r.proxyTemplate ?? null,
            httpStatus: r.httpStatus,
            latencyMs: Date.now() - t0,
            preview: content.slice(0, 200),
        };
    } catch (e) {
        return {
            ok: false,
            kind: e.kind ?? 'network',
            message: e.message ?? String(e),
            detail: e.detail ?? null,
            attempts: e.attempts ?? null,
            latencyMs: Date.now() - t0,
        };
    }
}

/** 人类可读的错误分类（UI 直接展示）。 */
export function describeError(e) {
    const kind = e?.kind ?? 'unknown';
    const map = {
        config: '配置缺失', auth: '鉴权失败 (401/403)', cors: '跨域被拦 (CORS)',
        network: '网络不可达', timeout: '请求超时', rate_limit: '限流 (429)',
        http: '端点错误', not_json: '返回非 JSON', schema: '数据结构不合格', unknown: '未知错误',
    };
    return '[' + (map[kind] ?? kind) + '] ' + String(e?.message ?? e);
}

export default {
    DEFAULT_SETTINGS,
    ST_PROXY_CANDIDATES,
    ApiError,
    normalizeBaseUrl,
    buildEndpoint,
    extractContent,
    extractJson,
    chat,
    requestJson,
    testConnection,
    fetchModels,
    describeError,
    cleanModelText,
};
