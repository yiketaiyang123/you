/**
 * core/pipeline_interceptor.js — 任务循环 orchestration（v6.0）
 * ============================================================================
 * 心智模型：世界助手基础任务 = 大脑；地图与空间探索任务 = 工具；地图页 = 工作台。
 * 有小地图 ⟺ scene_mode=CLOSED ⟺ 工作台挂载了当前封闭地图。
 *
 * 权威 5 步循环（第 9 轮定义 + 用户重构的 v6.0 提示词）：
 *  ① 主 AI 依桥接协议推进到封闭场景入口即停笔（提示词层约束，代码不校验）。
 *  ② 正文结尾输出 <!-- MAP_SIGNAL: 坐标链 -->，坐标只到场所名、由代码维护的细粒度链。
 *  ③ 插件收到信号后启动轮次链（v2.23，用户 2026-12-16 定序）：
 *       正文叙事 → **等 MVU 变量更新完** → 地图与空间探索任务 → 世界助手基础任务。
 *       · 链条在后台跑，宿主监听器立刻返回（不卡渲染、不卡变量写入、不卡玩家发送）；
 *       · 本地精确检索命中 -> 0 API，直接把存档渲染到工作台；
 *       · 未命中 -> 调用地图与空间探索任务，输入 = 该轮 AI 回复正文（原始，含信号注释）
 *         + 角色卡世界书；生成完整地图 -> 渲染到工作台（工作副本，离开才定稿）。
 *       · 断链修复后补发的信号 / 手动冷启动：正文末尾补 BOOTSTRAP: MID_SESSION 标记，
 *         建图按「中途补建」处理（玩家所在的房间作 node_1，不倒退剧情）。
 *  ④ 基础任务（快速模式）紧跟地图任务之后跑；慢速模式仍是发送前的前置简报。
 *     插件 AI 看得到【完整地图】（随插槽发出去的 {{INPUT_MAP_STATE}}），是正文 AI 与
 *     地图数据之间的桥梁；它回一个 JSON，JSON 部分由代码结算回写，director_guide 是
 *     给正文 AI 的文本——代码补上 {方向}、包好标签，追加到【本轮用户消息之后】
 *     （injectIntoUserTurn：聊天记录与本次请求各写一次）。失败才回落扩展提示位。
 *  ⑤ JSON 判定「离开」-> 先把当前封闭地图进度存档（真实到访时间、登记清单）-> 再转开放。
 *  ⑥ 断链修复：本地没有地图而正文显示玩家已在封闭场所内 -> 本轮【不改任何状态】，
 *     只提示正文 AI 补发信号（见 ③）。
 *
 * 短路（v4.0 起沿用）：功能开关集合为空时，基础任务不发 API、不产出（0 token）。
 * 输入分块：<前文剧情> 不含本轮输入，<本轮用户输入> 单独给（层数为 0 时也在）。
 * 输出格式（v6.0）：单一 JSON（requestJson）。
 *
 * 安全边界：
 *  - 插件 AI 失败 / 超时 / JSON 不合格：清注入、放行主 AI，绝不 abort。
 *  - 幂等：swipe/regenerate 用 (chat 长度 + 最后用户输入) 键去重。
 *  - 离开「先落盘再渲染」原子：落盘失败不得切 OPEN 态。
 */
import {
    getHistoryContext,
    getUserInputFromRequest,
    getGenerationKey,
    getLastCharacterMessage,
    getActiveWorldbookText,
    injectIntoUserTurn,
    injectIntoPromptArray,
    injectIntoSendTextarea,
    readSendTextarea,
    readAssistantReply,
    getLastUserMessage,
    getChatId,
    readPromptSlot,
    setPrompt,
    clearPrompt,
    setResidentPrompt,
    clearResidentPrompt,
    NON_ADVANCING_TYPES,
    installWorldbookActivation,
} from './st_adapter.js';
import {
    installVarGate, teardownVarGate, waitForVariablesSettled, getVarGateDiag,
} from './var_gate.js';
import {
    buildDailyMessages,
    buildMapMessages,
    buildMainInjection,
    buildStageView,
    stripInjection,
    INJECT_HEADER,
    NOTICE_HEADER,
} from '../prompts/index.js';
import { showThinking, hideThinking, clearThinking } from '../ui/thinking.js';
import { requestJson, describeError } from './api_client.js';
import { resolveSettingsForTask, applyTagFilters } from './task_settings.js';
import { keepBridge, invalidateBridgeCache } from './bridge_entry.js';
import {
    setTranscriptScope, recordSend, recordRecv, recordFail, log,
} from './transcript.js';
import { chatScope } from './storage_manager.js';
import {
    validateDailyResult,
    validateMapResult,
    summarizeWarnings,
    BOOTSTRAP_NOTICE,
} from './schema_validator.js';
import {
    normalizeState,
    buildMapState,
    applyDailyResult,
    registerFacility,
    enterFacility,
    leaveFacility,
} from './state_machine.js';
import { findMap, saveMap, loadMap } from './storage_manager.js';
import { installRollback, captureSnapshot, teardownRollback } from './rollback.js';
import { parseBattleSignal, setPendingEncounter, getPendingEncounter, clearPendingEncounter } from './battle_signal.js';
import { getFixedPack } from '../src/rules.js';

const SIGNAL_RE = /<!--\s*MAP_SIGNAL:\s*([\s\S]+?)\s*-->/g;
/** 建图任务 v6.0 规定的中途补建标记 */
const BOOTSTRAP_MARK = '<!-- BOOTSTRAP: MID_SESSION -->';
const BOOTSTRAP_MARK_RE = /<!--\s*BOOTSTRAP:\s*MID_SESSION\s*-->/;

let deps = null;
let observer = null;
let renderTimer = null;
let disabledCleaned = false;

// ---------------------------------------------------------------------------
// 通道路由（v1.4.3）
//  主通道 GENERATION_AFTER_COMMANDS：Generate() 在组装 prompt 之前 await 发出，监听器
//    也被逐个 await —— 唯一能「卡住不让发」的点，且早于读取 #send_textarea。
//    在这里跑完基础任务，把注入写回输入框，ST 随后读走并随本轮请求发出。
//  副通道 generate_interceptor / chat_completion_prompt_ready / after_combine：
//    宿主实现差异的兜底，只补注入、不重复调 API（同一轮由 pendingTurn 判定）。
//
//  注意：不能拿 chat 长度做「同一轮」的键 —— AFTER_COMMANDS 时本轮用户消息还没
//  进入 chat，等拦截器 / prompt_ready 到达时长度已经 +1。改用「玩家原话 + 时间窗」。
// ---------------------------------------------------------------------------
let pendingTurn = null;     // { input, at, key } 本轮已由某条通道认领
let claimedKey = null;      // 最近一次认领的 key（诊断用）
let lastInjection = '';     // 最近一次产出的注入文本（供后来的通道复用）
let lastRun = null;         // { key, source, at, ok, reason } —— 诊断面板展示
let lastDeliver = '';       // 最近一次注入落点：textarea | array | prompt
const TURN_TTL = 180000;    // 同一轮认定窗口（3 分钟；超过视为新的一轮）
const channels = { after_commands: 0, interceptor: 0, prompt_ready: 0, after_combine: 0 };

// ---------------------------------------------------------------------------
// 快速模式（v1.5.0 起；v2.23 按用户定序重排）：正文 AI 先写，插件 AI 事后维护地图。
//   · 轮次链（v2.23）：正文落楼 → 等 MVU 变量更新完 → 地图与空间探索任务（无信号跳过）
//     → 世界助手基础任务。全程后台串行，宿主监听器立刻返回（不卡渲染、不卡变量写入）。
//   · 用户发送（AFTER_COMMANDS）**不再等待**上一轮任务（用户 2026-12-16 明确要求），
//     只保证常驻状态块在。
//   · 触发点仍是 MESSAGE_RECEIVED（v1.5.1 起为主触发），GENERATION_ENDED 只作兜底；
//   · 常驻块每轮发送前都重写一次（v1.5.1）：宿主可能清空扩展提示位，
//     「文本没变就跳过」会让第二轮起静默丢失。
// ---------------------------------------------------------------------------
let stageCache = { text: '', at: 0, mapKey: '', writes: 0 };
let lastUserTurn = null;          // { input, at, chatId } 用于判断「这次生成是玩家行动触发的」
let lastMaintKey = '';            // 去重：同一条正文只维护一次（swipe 换文本才重跑）
let lastMode = 'fast';            // 诊断用：最近一次实际生效的叙事节奏
let isMaintaining = false;
let pendingMaintain = null;       // 队列里只保留最新一份
let maintainPromise = null;
let lastGate = null;              // 最近一次「等变量更新」的结果（诊断用）

// 任务时间线（诊断用）：手机上再出现「地图没完成基础任务就跑了」时，
// 把 WOA.diag().pipeline.timeline 贴出来就能看到每一步的起止时间与楼层。
const TIMELINE_MAX = 40;
let timeline = [];
function mark(kind, phase, info = {}) {
    timeline.push({ kind, phase, at: Date.now(), ...info });
    if (timeline.length > TIMELINE_MAX) timeline = timeline.slice(-TIMELINE_MAX);
}

// 同一聊天的建图、读档和快速维护共用串行队列。事件总线不必保证监听器执行顺序。
let sceneQueue = Promise.resolve();
let sceneEpoch = 0;
let mapSeq = 0;                 // 建图任务入队序号：用来判断「哪条建图排在本次维护之前」
let activeMap = null;           // { seq, task } 队列里最新的一条建图任务
let lastSignal = null;
function sceneGuard() {
    const epoch = sceneEpoch, chat = getChatId();
    return () => epoch === sceneEpoch && chat === getChatId();
}
function resetSceneQueue() {
    sceneEpoch++;
    sceneQueue = Promise.resolve();
    activeMap = lastSignal = pendingMaintain = maintainPromise = null;
    isMaintaining = maintenance.running = false;
}
function enqueueScene(work) {
    const current = sceneGuard();
    const task = sceneQueue.then(() => current() ? work(current) : { ok:false, message:'聊天已切换' });
    sceneQueue = task.catch(() => {});
    return task;
}
function enqueueMap(work) {
    const seq = ++mapSeq;
    const task = enqueueScene(async current => {
        const rec = { seq, start: Date.now(), end: 0, ok: null };
        mark('map', 'start', { seq, chat: getChatId() });
        try {
            const r = await work(current);
            rec.ok = r?.ok !== false;
            return r;
        } catch (e) {
            rec.ok = false;
            throw e;
        } finally {
            rec.end = Date.now();
            mark('map', 'end', { seq, ok: rec.ok, ms: rec.end - rec.start });
        }
    }).catch(e => {
        const message = describeError(e);
        toast('地图任务失败：' + message, 'err');
        return { ok:false, message };
    });
    const entry = { seq, task };
    activeMap = entry;
    task.then(() => { if (activeMap === entry) activeMap = null; });
    return task;
}
async function waitForMap() {
    const current = sceneGuard();
    while (activeMap && current()) {
        const result = await activeMap.task;
        if (!result?.ok) return false;
    }
    return current();
}

// readAssistantReply 会剥掉地图注释，必须从原始楼层取得信号。
/**
 * 只看信号、不建图（判重用）。
 * MVU 会在变量更新时改写 chat[id].mes（剥掉状态栏、追加占位符），所以**不能拿整段 mes 当去重键**：
 * 同一条信号在 MVU 改写前后会被当成两条 → 重复建图，而先入队的基础任务只等自己那一条。
 */
function peekMapSignal(msg) {
    if (!msg?.mes) return null;
    const matches = [...msg.mes.matchAll(SIGNAL_RE)];
    if (!matches.length) return null;
    const last = matches[matches.length - 1];
    return {
        location: String(last[1] ?? '').trim(),
        count: matches.length,
        tail: msg.mes.slice(last.index + last[0].length),
    };
}
/** 信号的身份键：聊天 + 楼层 + 坐标链（与 mes 的其余内容无关）。 */
function signalKey(msgId, location) {
    return JSON.stringify([getChatId(), msgId, String(location ?? '').trim()]);
}
function mapForMessage(msg) {
    const sig = peekMapSignal(msg);
    if (!sig) return null;
    const key = signalKey(msg.id, sig.location);
    if (lastSignal?.key === key) return lastSignal;
    if (sig.tail.trim()) toast('MAP_SIGNAL 之后仍有正文，已按容错处理','warn');
    if (sig.count > 1) toast('检测到多个 MAP_SIGNAL，仅处理最后一个','warn');
    const task = handleMapSignal(sig.location, msg.mes);
    lastSignal = {key, task, location: sig.location};
    return lastSignal;
}
const maintenance = {
    running: false, startedAt: 0, lastOk: null, lastError: '',
    lastDurationMs: 0, lastAt: 0, queued: 0, done: 0,
};

/** 叙事节奏：fast（默认）| slow。 */
function isFastMode(settings) {
    return String(settings?.narrativeMode ?? 'fast') === 'fast';
}

/** 是否就是刚才认领的那一轮：玩家原话一致且未超时。 */
function isSameTurn(input) {
    if (!pendingTurn) return false;
    if (Date.now() - pendingTurn.at > TURN_TTL) return false;
    return String(input ?? '').trim() === pendingTurn.input;
}

/** 文本里是否已含本插件的注入块（用于避免在整段 prompt 上重复追加）。 */
function hasInjection(text) {
    const s = String(text ?? '');
    return s.indexOf(INJECT_HEADER) !== -1;
}

export function getPipelineDiag() {
    let hostSlot = null;
    try { hostSlot = readPromptSlot('WOA_STAGE'); } catch (_) { hostSlot = null; }
    return {
        interceptor: typeof globalThis.woaGenerateInterceptor === 'function',
        claimedKey,
        lastInjectionLength: lastInjection.length,
        lastRun: lastRun ? { ...lastRun } : null,
        lastDeliver,
        channels: { ...channels },
        pendingTurn: pendingTurn ? { input: pendingTurn.input.slice(0, 40), at: pendingTurn.at } : null,
        lastUserTurn: lastUserTurn ? { input: String(lastUserTurn.input || '').slice(0, 40), at: lastUserTurn.at, chatId: lastUserTurn.chatId } : null,
        mode: lastMode,
        maintenance: { ...maintenance, waitingForMap: !!activeMap },
        chain: {
            claimed: chainClaim ? { ...chainClaim } : null,
            mapSeq,
            activeMapSeq: activeMap?.seq ?? null,
        },
        timeline: timeline.slice(-24),
        stage: {
            length: stageCache.text.length,
            updatedAt: stageCache.at,
            mapKey: stageCache.mapKey,
            writes: stageCache.writes,
            // 宿主里真的有这个提示位吗？——「看不见」时用它分辨「没写」还是「写了但界面不显示」
            hostSlot,
        },
        lastMaintKey,
        gate: lastGate ? { ...lastGate } : null,
        varGate: getVarGateDiag(),
    };
}

/** @param {object} d getSettings/getState/saveState/getCtx/toast/renderTail/refreshMinimap/invalidateStateCache */
export function configurePipeline(d) {
    deps = d;
    // 收发全文按聊天隔离；getCtx 缺失时 transcript 内部回落 'global'。
    setTranscriptScope(() => chatScope(d?.getCtx?.() ?? {}));
}

/** 对聊天上下文逐条应用任务级「正文标签排除与摘取」，保留 MAP_SIGNAL 注释。 */
function filterChatContext(list, cfg) {
    if (!Array.isArray(list)) return list;
    return list.map(m => ({ ...m, mes: applyTagFilters(m?.mes ?? '', cfg) }));
}

/**
 * 一次插件 AI 调用的旁路埋点封装；失败也记录，且绝不影响主流程。
 * 解析为 JSON（三类任务统一）；失败也记录，且绝不影响主流程。
 */
async function callWithTranscript(taskKey, messages, settings, opts = {}) {
    await recordSend(taskKey, messages, `模型 ${settings.model || '默认'} · ${settings.channel || 'auto'}`);
    try {
        const r = await requestJson(messages, settings, opts);
        await recordRecv(taskKey, r?.data, `${r?.latencyMs ?? '?'}ms · ${r?.attempts ?? 1} 次`);
        return r;
    } catch (e) {
        await recordFail(taskKey, e);
        throw e;
    }
}

function toast(msg, type = 'info') {
    try { deps?.toast?.(msg, type); } catch (_) { /* noop */ }
    console[type === 'err' ? 'error' : 'info']('[WOA][pipeline]', msg);
}

/** 让「插件 AI 失败」不阻塞主 AI：只记录并降级放行。 */
async function degrade(reason) {
    toast('插件 AI 本轮不可用，已按常规叙事放行：' + reason, 'err');
    try {
        await clearPrompt('WOA_DIRECTOR');
        // 桥接协议是纯常驻静态文本，失败降级不改动它（保留入口停笔约束）。
    } catch (e) { console.warn('[WOA] 降级清理失败', e); }
}

// ---------------------------------------------------------------------------
// 快速模式：维护与常驻状态块
// ---------------------------------------------------------------------------

/** 落盘：离开先存档再切 OPEN；探索期写工作副本。runDaily 与维护任务共用。 */
async function persistApplied(applied, currentMap, genKey = null, current = () => true) {
    const stamp = genKey ? { last_generation_key: genKey } : {};
    if (applied.lifecycle?.leaving) {
        const finalMap = applied.map ?? currentMap;
        if (finalMap) {
            const archived = { ...finalMap, drafting: false, last_visited_timestamp: new Date().toISOString() };
            await saveMap(archived.location_key, archived);           // 先落盘
            if (!current()) return;
            const regState = registerFacility(applied.state, archived);
            await deps.saveState({ ...regState, ...stamp });
            await captureSnapshot(regState);
        } else {
            await deps.saveState({ ...applied.state, ...stamp });
        }
        return { leaving: true };
    }
    if (applied.map && applied.map !== currentMap && applied.map.location_key) {
        await saveMap(applied.map.location_key, { ...applied.map, drafting: true });
    }
    if (!current()) return;
    await deps.saveState({ ...applied.state, ...stamp });
    if (current()) await captureSnapshot(applied.state, applied.map);
    return { leaving: false };
}

/**
 * 重算并写入常驻状态块。
 * v1.5.1：每轮发送前都强制写一次（refresh=true）。宿主可能在生成开始时重建
 * extensionPrompts，靠「文本没变就跳过」会让第二轮起静默丢失——这是 v1.5.0
 * 「诊断显示 653 字，但正文 AI 读不到」的根因。
 * 离开封闭场所时清空。
 * @returns {string} 当前状态块文本（无内容时为空串）
 */
async function ensureStagePrompt(settings, { refresh = false } = {}) {
    const state = normalizeState(await deps.getState());
    if (state.scene_mode !== 'CLOSED' || !state.current_map_key) {
        if (stageCache.text || refresh) {
            await clearResidentPrompt();
            stageCache = { text: '', at: 0, mapKey: '', writes: stageCache.writes };
        }
        return '';
    }
    const map = await loadMap(state.current_map_key);
    const text = buildStageView({ state, map });
    if (!text) {
        if (stageCache.text || refresh) {
            await clearResidentPrompt();
            stageCache = { text: '', at: 0, mapKey: '', writes: stageCache.writes };
        }
        return '';
    }
    if (text !== stageCache.text || refresh) {
        await setResidentPrompt(text, { depth: settings?.fastMode?.stageDepth ?? 1 });
        stageCache = {
            text, at: Date.now(), mapKey: state.current_map_key,
            writes: (stageCache.writes || 0) + 1,
        };
    }
    return text;
}

/**
 * 一次维护任务：读「本轮正文 + 前文剧情」，输出结构化变更，合并落盘。
 * 断链时把固定提示写进状态块，下一轮正文 AI 会补发信号。
 * @param {object} opts.turn 手动维护时外部指定的「玩家上一句」（默认取 lastUserTurn）
 */
async function runMaintenance(settings, reply, opts, current) {
    if (!deps || !settings?.enabled) return { skipped: 'disabled' };
    // 地图维护只看 MAP_EXPLORE：别的插槽开着，不该把地图任务拖起来
    const modulesEnabled = settings.modules ?? { MAP_EXPLORE: true };
    if (!modulesEnabled.MAP_EXPLORE) return { skipped: 'map-module-off' };

    const state = normalizeState(await deps.getState());
    const currentMap = state.scene_mode === 'CLOSED' && state.current_map_key
        ? await loadMap(state.current_map_key)
        : null;

    if (!current()) return;
    if (state.scene_mode === 'CLOSED' && !currentMap) throw new Error('封闭地图未读到，已跳过本轮维护');
    const wb = await getActiveWorldbookText('daily');
    const mapState = buildMapState(state, currentMap);
    const eff = resolveSettingsForTask(settings, 'daily');
    const dCfg = settings.taskConfig?.daily ?? {};
    const turn = (opts.turn != null)
        ? String(opts.turn)
        : ((lastUserTurn && Date.now() - lastUserTurn.at < TURN_TTL) ? lastUserTurn.input : '');

    const messages = buildDailyMessages({
        activeWorldbook: wb.text,
        chatContext: filterChatContext(getHistoryContext(dCfg.historyLayers ?? settings.historyLayers), dCfg),
        userInput: turn,
        assistantReply: String(reply?.text ?? ''),
        mapState,
        modulesEnabled,
        settings: eff,
        mode: 'fast',
    });
    if (!messages) return { skipped: 'short-circuit' };

    if (!current()) return;
    // 悬浮球 + 顶部提示：基础任务运行期间转圈（v2.23；纯 UI，不阻塞任何东西）
    showThinking('daily');
    let r;
    try {
        r = await callWithTranscript('daily', messages, eff);
    } finally {
        hideThinking();
    }
    if (!current()) return;
    const v = validateDailyResult(r.data, { mapState, enabledModules: modulesEnabled });
    if (!v.ok) throw new Error('维护任务输出不合格：' + v.errors.join('；'));
    if (v.warnings.length) console.debug('[WOA][maintain]', summarizeWarnings(v.warnings));

    // 断链：不虚构房间，只把「补发信号」的提示放进常驻块。
    if (v.value.bootstrap) {
        const text = NOTICE_HEADER + '\n<场景提示>\n' + BOOTSTRAP_NOTICE + '\n</场景提示>';
        await setResidentPrompt(text, { depth: settings.fastMode?.stageDepth ?? 1 });
        stageCache = { text, at: Date.now(), mapKey: '', writes: (stageCache.writes || 0) + 1 };
        await deps.saveState({ ...state, bootstrap_pending: true });
        await keepBridge(settings);
        console.info('[WOA] 维护任务判定断链：已把补发信号提示写进常驻状态块');
        return { bootstrap: true };
    }

    const applied = applyDailyResult(state, v.value, currentMap);
    const res = await persistApplied(applied, currentMap, null, current);
    if (!current()) return;
    await keepBridge(settings);
    if (!current()) return;

    // 状态块：常驻位，内容不截断
    await ensureStagePrompt(settings, { refresh: true });

    deps.renderTail?.();
    if (res.leaving) {
        await deps.refreshMinimap?.(true);
        toast('已收录当前场所进度，返回开放区域', 'ok');
    } else {
        deps.refreshMinimap?.();
    }
    console.info(`[WOA] 地图维护完成（${r.latencyMs}ms，${r.attempts} 次）`);
    return { leaving: !!res.leaving };
}

/**
 * 串行队列：同一时刻只跑一个维护；排队期间只保留最新一份（用户连发不会堆积）。
 * @returns {Promise<void>} 队列跑空的 promise（供等待用）
 */
function scheduleMaintenance(settings, reply, opts = {}) {
    // 入队时刻的建图序号：本任务只对「排在它之前」的建图任务负责。
    const seqAt = mapSeq;
    pendingMaintain = {
        settings, reply, opts,
        barrier: opts.mapTask || activeMap?.task || null,
        seqAt,
        current: sceneGuard(),
    };
    maintenance.queued++;
    if (isMaintaining) return maintainPromise;
    isMaintaining = true;
    const epoch = sceneEpoch;
    maintainPromise = (async () => {
        try {
            while (epoch === sceneEpoch && pendingMaintain) {
                const job = pendingMaintain;
                pendingMaintain = null;
                maintenance.running = true;
                maintenance.startedAt = Date.now();
                let yielded = false;      // 本轮把基础任务让给了更晚的建图任务
                try {
                    await enqueueScene(async current => {
                        const result = job.barrier ? await job.barrier : null;
                        if (!current() || !job.current()) return;
                        if (job.barrier && !result?.ok) throw new Error('建图未完成，本轮跳过维护：' + (result?.message || '未进入场所'));
                        // 队列里还有「比本任务更晚入队」的建图任务：绝不能在这里 await
                        //（它排在本次工作之后，等它会死锁），本轮直接让位，交给后入队的那条链。
                        if (activeMap && activeMap.seq > job.seqAt) {
                            console.info('[WOA] 仍有更晚的建图任务在队列中，本轮基础任务让位');
                            mark('daily', 'yield', { seqAt: job.seqAt, laterSeq: activeMap.seq });
                            yielded = true;
                            return;
                        }
                        mark('daily', 'start', { seqAt: job.seqAt, activeMapSeq: activeMap?.seq ?? null });
                        const t0 = Date.now();
                        try {
                            await runMaintenance(job.settings, job.reply, job.opts, current);
                        } finally {
                            mark('daily', 'end', { ms: Date.now() - t0 });
                        }
                    });
                    if (!job.current()) continue;
                    if (yielded) continue;            // 让位：不算成功也不算失败
                    maintenance.lastOk = true;
                    maintenance.lastError = '';
                } catch (e) {
                    if (!job.current()) continue;
                    maintenance.lastOk = false;
                    maintenance.lastError = describeError(e);
                    console.warn('[WOA] 维护任务失败（地图保持旧版）', e);
                } finally {
                    if (epoch === sceneEpoch) {
                        maintenance.running = false;
                        maintenance.lastDurationMs = Date.now() - maintenance.startedAt;
                        maintenance.lastAt = Date.now();
                        maintenance.done++;
                    }
                }
            }
        } finally {
            if (epoch === sceneEpoch) {
                isMaintaining = false;
                pendingMaintain = maintainPromise = null;
            }
        }
    })();
    return maintainPromise;
}

/**
 * 等维护跑完；超过 fastMode.timeoutMs 就放行（用旧状态）。
 * v2.23 起**不再用于阻塞玩家发送**（用户要求「不用等待基础任务完成」），
 * 只留给需要「确定跑完」的手动入口备用。
 */
async function waitForMaintenance(settings) {
    if (!isMaintaining || !maintainPromise) return true;
    const timeout = Math.max(1000, Number(settings?.fastMode?.timeoutMs ?? 20000));
    let timer = null;
    const ok = await Promise.race([
        maintainPromise.then(() => true).catch(() => true),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), timeout); }),
    ]);
    if (timer) clearTimeout(timer);
    return ok;
}

/** 同一条正文只维护一次；swipe / 重新生成会改文本，键随之变化。 */
function maintainKey(reply) {
    const t = String(reply?.text ?? '');
    let hash = 2166136261;
    for (let i=0;i<t.length;i++) hash=Math.imul(hash^t.charCodeAt(i),16777619);
    return [reply?.index ?? -1,t.length,hash].join(':');
}

/** 这次生成是否值得维护：快速 + 启用 + 玩家行动触发 + 同一聊天。 */
/**
 * 部分宿主（TT / 非标准发送流程）不会发 GENERATION_AFTER_COMMANDS，
 * lastUserTurn 永远是 null，维护任务就被 shouldMaintain 静默挡掉。
 * 这里用聊天里最后一条用户消息补建本轮凭据；只在没有凭据或跨聊天时补，
 * 不覆盖真正的 AFTER_COMMANDS 输入。
 */
function ensureLastUserTurn() {
    const chatId = getChatId();
    const sameChat = !lastUserTurn || !lastUserTurn.chatId || !chatId || lastUserTurn.chatId === chatId;
    const fresh = lastUserTurn && (Date.now() - Number(lastUserTurn.at || 0) < 600000);
    if (sameChat && fresh) return true;
    const last = getLastUserMessage();
    if (!last?.text) return false;
    lastUserTurn = { input: last.text, at: Date.now(), chatId };
    console.info('[WOA] 未收到发送钩子，按最后一条用户消息补建本轮凭据');
    return true;
}

async function shouldMaintain() {
    if (!deps) return null;
    ensureLastUserTurn();
    let settings;
    try { settings = await deps.getSettings(); } catch (_) { return null; }
    if (!settings?.enabled || !isFastMode(settings)) return null;
    lastMode = 'fast';
    if (!lastUserTurn || Date.now() - lastUserTurn.at > 600000) return null;
    const chatId = getChatId();
    if (lastUserTurn.chatId && chatId && lastUserTurn.chatId !== chatId) return null;
    return settings;
}

/**
 * 轮次链（v2.23，用户 2026-12-16 定序）：
 *   正文叙事 → 变量更新 → 地图与空间探索任务（没有信号就跳过）→ 世界助手基础任务
 *
 * 关键约束一：宿主的事件监听器是「按注册顺序逐个 await」的，而插件在扩展 boot 时就注册、
 * MVU 是进会话后才注册 —— 插件的监听器排在 MVU 前面。所以这里**绝不能 await**：
 * 监听器立刻返回，链条在后台跑，MVU 的变量写入与楼层渲染都不会被堵住。
 * 玩家也可以随时发下一句（onAfterCommands 不再等待上一轮任务）。
 *
 * 关键约束二（v2.23.2 修）：宿主在流式路径里会**先发 GENERATION_ENDED（script.js:3536，不 await）
 * 再发 MESSAGE_RECEIVED（3799）**，而插件两个事件都注册了轮次链 —— 同一轮会起两条链。
 * 两条链各自建图、各自排基础任务，而先入队的基础任务只等自己那条建图任务，
 * 于是「第二张图还在生成，基础任务已经开工」。所以同一楼层只允许认领一次。
 */
const CHAIN_CLAIM_TTL = 10 * 60 * 1000;
let chainClaim = null;            // { key, at } 已认领的楼层
function claimTurnChain(id) {
    const key = getChatId() + '#' + (Number.isInteger(id) ? id : 'last');
    const now = Date.now();
    if (chainClaim && chainClaim.key === key && now - chainClaim.at < CHAIN_CLAIM_TTL) return false;
    chainClaim = { key, at: now };
    return true;
}
/** swipe / 编辑 / 删楼层 / 切聊天之后，同一楼层允许重新起链。 */
function resetChainClaim() { chainClaim = null; }

/** 本轮正文楼层下标：事件带了就用它，否则退回到「最后一条 AI 楼层」。 */
function resolveTurnFloor(messageId) {
    const raw = Number(messageId);
    if (Number.isInteger(raw) && raw >= 0) return raw;
    const m = getLastCharacterMessage();
    return Number.isInteger(m?.id) ? m.id : null;
}

function onAssistantMessage(messageId, type) {
    if (String(type ?? '') === 'impersonate') return;
    const id = resolveTurnFloor(messageId);
    if (!claimTurnChain(id)) {          // 同一楼层已经有链在跑 / 跑过
        mark('chain', 'skip', { floor: id, reason: '同一楼层已认领' });
        return;
    }
    mark('chain', 'start', { floor: id });
    const current = sceneGuard();
    Promise.resolve()
        .then(() => runTurnChain(id, current))
        .catch(e => console.warn('[WOA] 轮次链异常', e));
}

async function runTurnChain(id, current) {
    const settings = await shouldMaintain();
    if (!current() || !settings) return;

    // ① 等变量更新完（MVU 写完 stat_data）才动插件任务
    const gate = await waitForVariablesSettled({
        messageId: id,
        timeoutMs: settings?.fastMode?.varGateTimeoutMs,
    });
    lastGate = { ...gate, messageId: id };
    mark('gate', 'done', { floor: id, reason: gate.reason, waitedMs: gate.waitedMs, ok: gate.ok });
    if (!current()) return;
    if (!gate.ok) console.warn('[WOA] 变量更新未确认（' + gate.reason + '），按已落地继续');

    // ② 变量落地后重读正文：此时拿到的是 MVU 处理过的版本
    const reply = readAssistantReply(id);
    const msg = getLastCharacterMessage();
    if (!reply?.text) return;
    // 等待期间又来了一楼 / swipe 换了文本：本轮作废，交给新一轮的链条
    if (msg && reply.index >= 0 && msg.id !== reply.index) return;
    if (msg && getLastCharacterMessage()?.mes !== msg.mes) return;

    // ③ 先判重（同一段正文只维护一次），**再**决定要不要建图。
    //    顺序反了的话，被判重掉的那条链也已经白跑了一次地图 API。
    const sig = peekMapSignal(msg);
    const key = maintainKey(reply) + (sig ? ':' + sig.location : '');
    if (key === lastMaintKey) return;
    lastMaintKey = key;

    // ④ 地图与空间探索任务（没有 MAP_SIGNAL 就跳过）→ ⑤ 基础任务（排在地图之后）
    const signal = sig ? mapForMessage(msg) : null;
    await scheduleMaintenance(settings, reply, { mapTask: signal?.task, turn: lastUserTurn?.input });
}

function onGenerationEnded() {
    return onAssistantMessage();
}

/** 从坐标链拆出「场所名 + 父级开放坐标」，坐标只到场所名、不含房间名。 */
function splitCoordinate(locationKey) {    const p = String(locationKey ?? '').trim();
    const seg = p.split('-');
    const facilityName = (seg[seg.length - 1] || '').trim() || '未知封闭场所';
    const parentOpenCoordinate = seg.length > 1 ? seg.slice(0, -1).join('-') : p;
    return { facilityName, parentOpenCoordinate };
}

/**
 * 主通道：Generate() 在组装 prompt 之前 await 发出（script.js:4321）。
 * 监听器被逐个 await，所以这里 await 插件 AI = 玩家点击发送后真的会等待。
 * 跑完后把注入写回 #send_textarea（Generate 在 4401 行才读它），本轮请求必然带上。
 *
 * @param {string} type    normal / regenerate / swipe / quiet / impersonate / continue
 * @param {object} options Generate 的选项对象（含 automatic_trigger / quiet_prompt）
 * @param {boolean} dryRun 试算 token 等场景，不介入
 */
async function onAfterCommands(type, options, dryRun) {
    if (!deps || dryRun) return;
    const t = String(type ?? '');
    if (NON_ADVANCING_TYPES.indexOf(t) !== -1) return;
    if (t === 'summary') return;
    // 自动触发 / 摘要类没有「本轮玩家输入」，不介入（输入框里可能残留草稿）
    if (options && (options.automatic_trigger || options.quiet_prompt)) return;

    const input = stripInjection(readSendTextarea()).trim();
    if (!input) return;                    // 空输入：交给宿主按 send_if_empty 等逻辑走

    channels.after_commands++;
    lastUserTurn = { input, at: Date.now(), chatId: getChatId() };

    let settings = null;
    try { settings = await deps.getSettings(); } catch (_) { /* 读不到按慢速兜底 */ }

    // 快速模式（v2.23）：不阻塞发送。上一轮的地图 / 基础任务在后台串行队列里跑，
    // 玩家随时可以发下一句（用户明确要求「不用等待基础任务完成」）。
    // 这里只保证常驻状态块在（本地读写，几毫秒；每轮必须重写，宿主可能已重建 extensionPrompts）。
    if (isFastMode(settings)) {
        lastMode = 'fast';
        if (!settings?.enabled) return;
        try { await ensureStagePrompt(settings, { refresh: true }); } catch (e) { console.warn('[WOA] 状态块刷新失败', e); }
        // 发送前把四条常驻协议核对一遍（读宿主缓存 + 比正文，一致就 0 写入）。
        // 为什么必须在这里做：宿主 1.19 的 worldInfoCache 是 cloneOnGet 的快照，
        // 玩家在世界书面板里任何一次编辑都会用**面板那份旧快照**整体覆盖缓存与磁盘，
        // 把我们的条目抹掉；条目被抹掉后如果不在发送前补回来，这一轮正文 AI 就收不到协议
        // ——这就是「注入后看不到 / 时而有时而无」。超时就放行，绝不因写盘卡住发送。
        try {
            await Promise.race([
                keepBridge(settings),
                new Promise(r => setTimeout(r, 2500)),
            ]);
        } catch (e) { console.warn('[WOA] 发送前同步协议失败', e); }
        return;
    }
    lastMode = 'slow';

    if (isSameTurn(input)) {
        // 同一轮被重复触发（宿主重试 / 连点）：只补注入，不再调一次插件 AI
        if (lastRun?.ok && lastInjection) injectIntoSendTextarea(lastInjection);
        return;
    }
    const key = getGenerationKey(input);
    claimedKey = key;
    pendingTurn = { input, at: Date.now(), key };
    return runDaily({ source: 'after_commands', key, turnInput: input, writeTextarea: true });
}

/**
 * 生成前拦截器（manifest.generate_interceptor 指向本函数，挂在 globalThis 上）。
 * 官方 ST 会调用它；TT 实测不调，所以它是副通道。
 * 若主通道已跑过本轮，这里只把注入补进本次请求数组，绝不重复调 API。
 */
export async function woaGenerateInterceptor(coreChat, _contextSize, _abort, type) {
    if (NON_ADVANCING_TYPES.indexOf(String(type ?? '')) !== -1) return;
    // 快速模式：插件 AI 已改为叙事后维护，前置通道一律不介入
    if (deps) {
        let s = null;
        try { s = await deps.getSettings(); } catch (_) { /* noop */ }
        if (isFastMode(s)) return;
    }
    channels.interceptor++;
    const input = String(getUserInputFromRequest(coreChat) ?? '').trim();
    if (!input) return;

    if (isSameTurn(input)) {
        if (lastRun?.ok && lastInjection) injectIntoUserTurn(coreChat, lastInjection);
        return;
    }
    const key = getGenerationKey(input);
    claimedKey = key;
    pendingTurn = { input, at: Date.now(), key };
    return runDaily({ coreChat, promptChat: null, source: 'interceptor', key, turnInput: input });
}

/**
 * 基础任务主体。所有通道共用：
 *  - coreChat     ：拦截器拿到的 ST 聊天数组（{is_user, mes}）；可为 null
 *  - promptChat   ：已格式化的最终请求数组（{role, content}）；可为 null
 *  - turnInput    ：本轮玩家原话（AFTER_COMMANDS 阶段 chat 里还没有，必须外部传入）
 *  - writeTextarea：主通道专用，注入写回输入框（Generate 稍后读取）
 * 三者都没有注入落点时只结算状态（用于兜底重试）。
 */
async function runDaily({
    coreChat = null, promptChat = null, source = 'interceptor', key = null,
    turnInput = null, writeTextarea = false,
    manual = false, inject = true, calibration = false,
}) {
    if (!deps) return;
    lastInjection = '';     // 新一轮：旧的注入文本不得被复用（失败时尤其明显）
    let settings;
    try { settings = await deps.getSettings(); } catch (_) { return; }
    // 快速模式：前置基础任务整体不跑（改由正文落楼后的维护触发）
    // 手动校准是用户主动点的一次性动作，两种模式都允许。
    if (!manual && isFastMode(settings)) return;
    if (!settings?.enabled) {
        if (!disabledCleaned) {
            await clearPrompt('WOA_BRIDGE');
            await clearPrompt('WOA_DIRECTOR');
            disabledCleaned = true;
        }
        lastRun = { key, source, at: Date.now(), ok: false, reason: '插件已停用' };
        return;
    }
    disabledCleaned = false;

    // 短路 v4.0：功能开关集合为空 -> 跳过基础任务 API（0 token）。
    // 地图维护只在 MAP_EXPLORE 开启时运行；其它插槽由各自的接线层负责
    const modulesEnabled = settings.modules ?? { MAP_EXPLORE: true };
    if (!modulesEnabled.MAP_EXPLORE) {
        await clearPrompt('WOA_DIRECTOR');
        lastRun = { key, source, at: Date.now(), ok: false, reason: '地图插槽关闭（0 API）' };
        return;
    }

    const genKey = key ?? getGenerationKey();
    let state = normalizeState(await deps.getState());
    if (state.last_generation_key === genKey) {
        console.debug('[WOA] 幂等跳过（swipe/重复触发）', genKey);
        return;
    }

    let thinkingShown = false;
    try {
        const [wb, currentMap] = await Promise.all([
            getActiveWorldbookText('daily'),
            state.scene_mode === 'CLOSED' && state.current_map_key
                ? loadMap(state.current_map_key)
                : Promise.resolve(null),
        ]);

        // v6.0：插件 AI 看得到完整地图。这是插槽 <地图与地点数据> 的内容，
        // 由 buildDailyMessages 填进插槽、随插槽拼进外壳的 SYSTEM 段。
        const mapState = buildMapState(state, currentMap);

        // v1.2.0：任务级预设 / 可见历史楼层 / 标签排除与摘取真实生效；
        // 未配置预设时 resolveSettingsForTask 原样返回 settings。
        const eff = resolveSettingsForTask(settings, 'daily');
        const dCfg = settings.taskConfig?.daily ?? {};
        // <前文剧情> 不含本轮输入；<本轮用户输入> 单独给，历史层数为 0 时也在。
        const rawInput = turnInput != null ? String(turnInput) : getUserInputFromRequest(coreChat);
        const userInput = filterChatContext([{ role: 'user', name: '用户', mes: rawInput }], dCfg)[0]?.mes ?? rawInput;
        const messages = buildDailyMessages({
            activeWorldbook: wb.text,
            chatContext: filterChatContext(getHistoryContext(dCfg.historyLayers ?? settings.historyLayers), dCfg),
            userInput,
            mapState,
            modulesEnabled,
            settings: eff,
            // 校准不是「事后维护」，用前置外壳（没有 <本轮正文>），语义才对
            mode: calibration ? 'slow' : undefined,
            calibration,
        });
        if (!messages) { await clearPrompt('WOA_DIRECTOR'); return; }  // 双保险短路

        showThinking('daily'); thinkingShown = true;
        const r = await callWithTranscript('daily', messages, eff);
        const v = validateDailyResult(r.data, { mapState, enabledModules: modulesEnabled });
        if (!v.ok) throw new Error('基础任务输出不合格：' + v.errors.join('；'));
        if (v.warnings.length) console.debug('[WOA][daily]', summarizeWarnings(v.warnings));

        /**
         * 把给正文 AI 的内容放进「本轮用户消息之后」。
         * 主通道写输入框（Generate 稍后读走 → chat.push → 组装 prompt），只写这一处，
         * 避免和聊天记录重复；副通道写各自拿到的数组。都失败才回落扩展提示位。
         * inject=false（手动校准）：已经生成完毕，没有「本轮请求」，只结算数据。
         */
        const deliver = async (injection) => {
            const text = String(injection ?? '');
            lastInjection = text;
            if (!inject) { lastDeliver = 'none'; return; }
            let wrote = false;
            if (text) {
                if (writeTextarea) {
                    // 源头注入：写入后本轮请求、聊天记录、swipe 全都自带，无需再改数组
                    wrote = injectIntoSendTextarea(text, turnInput != null ? String(turnInput) : undefined);
                } else {
                    wrote = (await injectIntoUserTurn(coreChat, text)) || wrote;
                    if (promptChat) wrote = injectIntoPromptArray(promptChat, text) || wrote;
                }
            }
            lastDeliver = wrote ? (writeTextarea ? 'textarea' : 'array') : (text ? 'prompt' : '');
            if (wrote) await clearPrompt('WOA_DIRECTOR');
            else if (text) await setPrompt('WOA_DIRECTOR', text);   // 最后兜底：扩展提示位
            else await clearPrompt('WOA_DIRECTOR');
        };

        // ⑥ 断链修复：正文显示玩家已在封闭场所内，但本地没有这张地图。本轮不改任何状态，
        //    只记下「待补建」并提示正文 AI 补发信号（其后的建图按中途补建处理）。
        if (v.value.bootstrap) {
            const flagged = { ...state, bootstrap_pending: true, last_generation_key: genKey };
            await deps.saveState(flagged);
            await captureSnapshot(flagged, currentMap);
            await keepBridge(settings);
            await deliver(buildMainInjection({ kind: 'notice', text: BOOTSTRAP_NOTICE }));
            lastRun = { key: genKey, source, at: Date.now(), ok: true, reason: '断链修复：提示正文补发信号' };
            console.info('[WOA] 断链修复：已在封闭场所内但本地无地图，已提示正文 AI 补发信号');
            return;
        }

        const applied = applyDailyResult(state, v.value, currentMap);

        // ⑤ 离开：先把当前封闭地图进度定稿落盘，再转 OPEN（落盘失败不得切换）。
        const persisted = await persistApplied(applied, currentMap, genKey);
        if (persisted.leaving) {
            await clearResidentPrompt();
            toast('已收录当前场所进度，返回开放区域', 'ok');
        }

        // 常驻桥接（纯静态，位置由 keepBridge 按模式保证）。
        await keepBridge(settings);
        // 给正文 AI 的内容写进「本轮用户消息之后」（§21.1 硬规则：必须在用户输入后面）。
        // 扩展提示位不再承载它——那个位置在聊天记录之前。
        await deliver(buildMainInjection({
            kind: applied.state.scene_mode === 'CLOSED' ? 'node' : 'scene',
            guide: v.value.director_guide,
            state: applied.state,
            map: applied.map,
        }));

        // 离开判定成功后切到开放视图（收起小地图、刷新尾框）；探索期仅常规刷新。
        deps.renderTail?.();
        if (applied.lifecycle?.leaving) await deps.refreshMinimap?.(true);
        else deps.refreshMinimap?.();

        console.info(`[WOA] 基础任务完成（${r.channel} 通道，${r.latencyMs}ms，${r.attempts} 次）`);
        lastRun = { key: genKey, source, at: Date.now(), ok: true, reason: '' };
    } catch (e) {
        // 不推进 last_generation_key：同输入重试时可再次尝试。
        lastRun = { key: genKey, source, at: Date.now(), ok: false, reason: describeError(e) };
        await degrade(describeError(e));
    } finally {
        if (thinkingShown) hideThinking();
    }
}

/** 切换进封闭模式（工作台挂载）并刷新 UI。 */
async function enterMode(map, restored, current) {
    let state = normalizeState(await deps.getState());
    const { parentOpenCoordinate } = splitCoordinate(map.location_key);
    if (!current()) return;
    const enriched = { ...map, parent_open_coordinate: map.parent_open_coordinate || parentOpenCoordinate };
    state = enterFacility(state, enriched);
    state.last_generation_key = null;
    await deps.saveState(state);
    if (!current()) return;
    await clearPrompt('WOA_DIRECTOR');
    const settings = await deps.getSettings().catch(() => null);
    await keepBridge(settings);
    if (!current()) return;
    // 快速模式：进入场所立即把状态块写进常驻位（下一轮正文 AI 就能读到）
    if (isFastMode(settings)) {
        try { await ensureStagePrompt(settings, { refresh: true }); } catch (e) { console.warn('[WOA] 状态块写入失败', e); }
    }
    if (!current()) return;
    toast(restored ? '已命中本地存档，0 次 API 调用切换到封闭模式' : '新场所建图完成，已显示在地图工作台', 'ok');
    deps.renderTail?.();
    await deps.refreshMinimap?.(true);   // 立即把封闭地图呈现到工作台（v4.0 步骤③）
    if (current()) await captureSnapshot(state, enriched);
}

/**
 * 捕获到 MAP_SIGNAL（步骤③）：本地精确检索优先，未命中才调用地图与空间探索任务。
 * locationKey = 注释里的坐标链（只到场所名）；插件不生成、不改写坐标。
 */
export function handleMapSignal(signalText, entryText) {
    return enqueueMap(current => generateMap(signalText, entryText, current));
}
async function generateMap(signalText, entryText, current) {
    if (!deps) return;
    const locationKey = String(signalText ?? '').trim();
    if (!locationKey) { toast('MAP_SIGNAL 内容为空，已忽略', 'err'); return; }
    const { facilityName, parentOpenCoordinate } = splitCoordinate(locationKey);
    const state0 = normalizeState(await deps.getState());

    // 精确检索（E2 结案：去掉别名模糊兜底）：命中直接渲染，0 API。
    const hit = await findMap(locationKey);
    if (hit) { await enterMode(hit.map, true, current); return {ok:current(), restored:true}; }

    let thinkingShown = false;
    try {
        const settings = await deps.getSettings();
        const eff = resolveSettingsForTask(settings, 'map');
        const mCfg = settings.taskConfig?.map ?? {};
        const wb = await getActiveWorldbookText('map');
        // 输入只有两项：世界书 + 该轮正文原始文本（保留结尾 MAP_SIGNAL 注释）。
        // v1.2.0 标签过滤会保护 MAP_SIGNAL 注释，摘取标签未命中时回落整段正文。
        let entry = applyTagFilters(String(entryText ?? ''), mCfg);
        // 中途补建：这条信号是断链修复后补发的，正文写的不是入口而是玩家当前所在的房间
        if (state0.bootstrap_pending && !BOOTSTRAP_MARK_RE.test(entry)) entry += '\n\n' + BOOTSTRAP_MARK;
        const messages = buildMapMessages({
            activeWorldbook: wb.text,
            entryContext: entry,
            settings: eff,
        });
        showThinking('map'); thinkingShown = true;
        if (!current()) return { ok:false };
        const r = await callWithTranscript('map', messages, eff);
        if (!current()) return { ok:false };
        const v = validateMapResult(r.data, { locationKey, parentOpenCoordinate });
        if (!v.ok) throw new Error('地图任务输出不合格：' + v.errors.join('；'));
        if (v.warnings.length) console.debug('[WOA][map]', summarizeWarnings(v.warnings));
        // 工作副本：立即渲染到工作台；离开时才由基础任务定稿进已收录清单。
        const draft = { ...v.value, drafting: true };
        await saveMap(locationKey, draft);
        if (!current()) return {ok:false};
        await enterMode(draft, false, current);
        return {ok:current(), restored:false};
    } catch (e) {
        const message = describeError(e);
        if (current()) toast('封闭场景建图失败，本轮不维护旧地图：' + message, 'err');
        return {ok:false, message};
    } finally {
        if (thinkingShown) hideThinking();
    }
}

/** 冷启动建图：开场白直接处于封闭场所内、未经入口信号时的手动补偿。 */
export function coldStartGenerate(facilityName) {
    return enqueueMap(current => generateColdMap(facilityName, current));
}
async function generateColdMap(facilityName, current) {
    if (!deps) return { ok: false, message: '插件尚未初始化' };
    const state = normalizeState(await deps.getState());
    const name = String(facilityName ?? '').trim() || '未知封闭场所';
    const parentOpenCoordinate = state.full_coordinate;
    const locationKey = parentOpenCoordinate + '-' + name;
    let thinkingShown = false;
    try {
        const hit = await findMap(locationKey);
        if (hit) { await enterMode(hit.map, true, current); return { ok: current(), restored: true }; }
        const settings = await deps.getSettings();
        const eff = resolveSettingsForTask(settings, 'map');
        const mCfg = settings.taskConfig?.map ?? {};
        const wb = await getActiveWorldbookText('map');
        const last = getLastCharacterMessage();
        // 冷启动：开场白就直接在封闭场所里，正文写的不是入口——按中途补建处理
        let entry = applyTagFilters(last?.mes ?? '', mCfg);
        if (!BOOTSTRAP_MARK_RE.test(entry)) entry += '\n\n' + BOOTSTRAP_MARK;
        const messages = buildMapMessages({
            activeWorldbook: wb.text,
            entryContext: entry,
            settings: eff,
        });
        showThinking('map'); thinkingShown = true;
        if (!current()) return { ok:false };
        const r = await callWithTranscript('map', messages, eff);
        if (!current()) return { ok:false };
        const v = validateMapResult(r.data, { locationKey, parentOpenCoordinate });
        if (!v.ok) throw new Error('地图任务输出不合格：' + v.errors.join('；'));
        await saveMap(locationKey, { ...v.value, drafting: true });
        await enterMode({ ...v.value, drafting: true }, false, current);
        return { ok: true, restored: false };
    } catch (e) {
        const msg = describeError(e);
        toast('冷启动建图失败：' + msg, 'err');
        return { ok: false, message: msg };
    } finally {
        if (thinkingShown) hideThinking();
    }
}

/** 手动「离开场所」按钮：确定性兜底路径，代码直接触发；先存进度再转开放（0 Token）。 */
export async function leaveFacilityNow() {
    if (!deps) return;
    let state = normalizeState(await deps.getState());
    if (state.scene_mode !== 'CLOSED') { toast('当前不在封闭场所内'); return; }
    try {
        const map = state.current_map_key ? await loadMap(state.current_map_key) : null;
        if (map) {
            const archived = { ...map, drafting: false, last_visited_timestamp: new Date().toISOString() };
            await saveMap(archived.location_key, archived);          // 先落盘
            state = registerFacility(state, archived);
        }
        state = leaveFacility(state);
        state.last_generation_key = null;
        await deps.saveState(state);
        await clearPrompt('WOA_DIRECTOR');
        await clearResidentPrompt();
        stageCache = { text: '', at: 0, mapKey: '', writes: stageCache.writes };
        deps.renderTail?.();
        await deps.refreshMinimap?.(true);   // 转开放态：收起小地图视图（两态轮番）
        await captureSnapshot(state);
        toast('已返回外部开放区域，场所进度已保存', 'ok');
    } catch (e) {
        toast('离开失败（存档未写入，状态保持不变）：' + describeError(e), 'err');
    }
}

// ---------------------------------------------------------------------------
// 手动工具（v1.5.1）
//   手动校准：开放场景调一次插件 AI，只更新位置 / 氛围 / 附近地点，不写正文。
//   手动维护：封闭场景用最后一条正文重跑一次维护——维护失败不必重新生成正文。
// ---------------------------------------------------------------------------

/** 手动校准区域位置（开放场景）。只结算数据，不向任何地方注入简报。 */
export async function manualCalibrate() {
    if (!deps) return { ok: false, message: '插件尚未初始化' };
    let settings;
    try { settings = await deps.getSettings(); } catch (e) { return { ok: false, message: describeError(e) }; }
    if (!settings?.enabled) return { ok: false, message: '插件已停用' };
    if (isFastMode(settings) && !await waitForMap()) return {ok:false, message:'地图未就绪，已取消本次操作'};
    const state = normalizeState(await deps.getState());
    if (state.scene_mode === 'CLOSED') {
        return { ok: false, message: '当前在封闭场所内，请用「手动维护封闭地图」' };
    }
    const last = getLastUserMessage();
    const turn = last?.text || '（校准）';
    lastMode = isFastMode(settings) ? 'fast' : 'slow';
    lastRun = { key: null, source: 'manual_calibrate', at: Date.now(), ok: false, reason: '进行中' };
    try {
        await runDaily({
            source: 'manual_calibrate',
            key: 'calib:' + Date.now(),
            turnInput: turn,
            manual: true,
            inject: false,
            calibration: true,
        });
        if (!lastRun?.ok) return { ok: false, message: lastRun?.reason || '校准没有产出' };
        deps.renderTail?.();
        await deps.refreshMinimap?.(true);
        return { ok: true, message: '区域位置已更新' };
    } catch (e) {
        const msg = describeError(e);
        lastRun = { key: null, source: 'manual_calibrate', at: Date.now(), ok: false, reason: msg };
        return { ok: false, message: msg };
    }
}

/** 手动维护封闭地图（封闭场景）。用最后一条 AI 正文重跑一次维护。 */
export async function manualMaintain() {
    if (!deps) return { ok: false, message: '插件尚未初始化' };
    let settings;
    try { settings = await deps.getSettings(); } catch (e) { return { ok: false, message: describeError(e) }; }
    if (!settings?.enabled) return { ok: false, message: '插件已停用' };
    if (isFastMode(settings) && !await waitForMap()) return {ok:false, message:'地图未就绪，已取消本次操作'};
    const state = normalizeState(await deps.getState());
    if (state.scene_mode !== 'CLOSED') {
        return { ok: false, message: '当前不在封闭场所内，请用「手动校准区域位置」' };
    }
    if (!isFastMode(settings)) {
        return { ok: false, message: '当前是慢速模式：每轮发送前已自动维护，无需手动' };
    }
    const reply = readAssistantReply();
    if (!reply?.text) return { ok: false, message: '没有可用的正文：最后一条 AI 消息是空的' };
    const turn = getLastUserMessage()?.text ?? '';
    const msg = getLastCharacterMessage();
    const sig = peekMapSignal(msg);
    const key = maintainKey(reply) + (sig ? ':' + sig.location : '');
    lastMaintKey = key;         // 手动跑过就不再让随后的事件重复跑同一段正文
    try {
        await scheduleMaintenance(settings, reply, { turn });
        if (maintenance.lastOk === false) {
            return { ok: false, message: maintenance.lastError || '维护失败（地图保持旧版）' };
        }
        return { ok: true, message: `已按最后一条正文维护（${maintenance.lastDurationMs || 0}ms）` };
    } catch (e) {
        return { ok: false, message: describeError(e) };
    }
}

/** 读当前状态块全文（预览用；同时给出宿主里是否真的存在这个提示位）。 */
export async function getStageText() {
    if (!deps) return { ok: false, message: '插件尚未初始化', text: '', hostSlot: null };
    const state = normalizeState(await deps.getState());
    if (state.scene_mode !== 'CLOSED' || !state.current_map_key) {
        return { ok: false, message: '当前不在封闭场所内，没有常驻状态块', text: '', hostSlot: null };
    }
    const map = await loadMap(state.current_map_key);
    const text = buildStageView({ state, map });
    let hostSlot = null;
    try { hostSlot = readPromptSlot('WOA_STAGE'); } catch (_) { hostSlot = null; }
    return { ok: !!text, text, hostSlot, message: text ? '' : '地图为空，拼不出状态块' };
}

/** 立即重写一次常驻状态块（诊断页用）。 */
export async function rewriteStagePrompt() {
    if (!deps) return { ok: false, message: '插件尚未初始化' };
    let settings = null;
    try { settings = await deps.getSettings(); } catch (_) { /* noop */ }
    const text = await ensureStagePrompt(settings, { refresh: true });
    if (!text) return { ok: false, message: '当前不在封闭场所内，没有状态块可写' };
    return { ok: true, message: `状态块已写入常驻位（${text.length} 字）` };
}

// ---------------------------------------------------------------------------
// 事件与 DOM 保底
// ---------------------------------------------------------------------------

async function onMessageReceived() {
    const msg = getLastCharacterMessage();
    if (!msg) { deps?.renderTail?.(); return; }
    // v2.23：地图与基础任务已改由轮次链在「变量更新之后」启动（见 onAssistantMessage）。
    // 这里只做本地、轻量的战斗信号解析，绝不 await 任何插件 AI 调用 ——
    // 监听器一旦 await，MVU 的变量写入与楼层渲染就会被堵在后面。

    // 战斗信号（P1-4）：正文 AI 在交手前停笔时带的敌人数据。
    // 只解析与暂存，真正的入口（对战按钮 / 自动开战）由 P1-5 接。
    try {
        const sig = parseBattleSignal(msg.mes, getFixedPack());
        if (sig.ok && deps?.canQueueBattle?.() === false) {
            toast('当前战斗尚未收战，已保留原战斗', 'warn');
        } else if (sig.ok) {
            // 把触发楼层一起记住：交战牌钉在这一楼，之后的新楼层不再把它带走。
            const enc = setPendingEncounter(sig, msg.mes, { floor: msg.id, sendDate: msg.sendDate ?? null });
            // 落盘 + 让战牌进入「待战」态：刷新页面后按钮要能自己回来
            try { deps?.onBattlePending?.(enc); } catch (_) { /* noop */ }
            const names = sig.enemies.slice(0, 3).map(e => e.name + '(Lv.' + e.level + ')').join('、');
            toast('检测到战斗信号：' + sig.enemies.length + ' 名敌人 · ' + names
                + (sig.enemies.length > 3 ? ' …' : ''), 'ok');
            if (sig.warnings.length) console.info('[WOA] 战斗信号警告：' + sig.warnings.join('；'));
        } else if (!sig.none) {
            // 有信号但解析不出来：明确告诉玩家，别静默
            toast('BATTLE_SIGNAL 解析失败：' + (sig.errors[0] || '未知原因'), 'err');
            console.warn('[WOA] 战斗信号解析失败：' + (sig.errors || []).join('；') + ' · 原文 ' + sig.raw.slice(0, 200));
        }
        // 注意：新一楼没有信号时【不再】清掉待战。
        // 直接回复也不清掉待战：交战牌按「触发楼层后面还有没有消息」切成逃跑态，
        // 删掉回复后会恢复。待战的出口只有开战、被新信号替换、手动清理。
    } catch (e) {
        console.warn('[WOA] 战斗信号处理异常', e);
    }

    // 新 AI 叙事落楼：如果此时有战果牌，就把它锚到这一楼（战报跟随最新消息，
    // 但删掉 / 重生成该楼层后能判断出旧战果失效）。
    try { deps?.onBattleResultMessage?.(msg); } catch (_) { /* noop */ }
    deps?.renderTail?.();
}

function scheduleRender() {
    if (renderTimer) clearTimeout(renderTimer);
    renderTimer = setTimeout(() => {
        renderTimer = null;
        deps?.renderTail?.();
        // 尾框重绘时顺带静默刷新地图页（force=false：面板没开就不打扰玩家）
        deps?.refreshMinimap?.();
    }, 260);
}

function installDomObserver() {
    if (observer || typeof MutationObserver === 'undefined') return;
    const chat = document.querySelector('#chat');
    if (!chat) return;
    observer = new MutationObserver(muts => {
        for (const mu of muts) {
            if (mu.addedNodes?.length || mu.removedNodes?.length) { scheduleRender(); break; }
        }
    });
    observer.observe(chat, { childList: true, subtree: false });
}

/**
 * 副通道 A：请求数组已组装、尚未发出（payload: { chat, dryRun }）。
 * chat completion 专用；官方 ST 也会发。主通道已跑过本轮时只补文本。
 */
async function onPromptReady(data) {
    if (!deps || !data) return;
    // 快速模式：常驻状态块由宿主在组装时插入，这里不介入
    {
        let s = null;
        try { s = await deps.getSettings(); } catch (_) { /* noop */ }
        if (isFastMode(s)) return;
    }
    // 兼容两种 payload：{ chat, dryRun } 或直接给数组
    const chat = Array.isArray(data) ? data : data.chat;
    const dryRun = !Array.isArray(data) && !!data.dryRun;
    if (dryRun || !Array.isArray(chat) || !chat.length) return;
    // 最后一条必须是 user（本轮玩家输入）；否则是续写 / quiet 之类，不介入
    let lastUser = -1;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (String(chat[i]?.role ?? '').toLowerCase() === 'user') { lastUser = i; break; }
    }
    if (lastUser < 0) return;

    channels.prompt_ready++;
    const input = stripInjection(String(chat[lastUser]?.content ?? '')).trim();
    if (!input) return;

    if (isSameTurn(input)) {
        // 主通道已产出：补进这个数组（幂等，剥旧块再写）
        if (lastRun?.ok && lastInjection) injectIntoPromptArray(chat, lastInjection);
        return;
    }
    const key = getGenerationKey(input);
    claimedKey = key;
    pendingTurn = { input, at: Date.now(), key };
    console.info('[WOA] 走 chat_completion_prompt_ready 通道（主通道未触发）');
    await runDaily({ coreChat: null, promptChat: chat, source: 'prompt_ready', key, turnInput: input });
}

/**
 * 副通道 B：纯文本补全的整段 prompt 已拼好（payload: { prompt, dryRun }）。
 * textgen / kobold 等非 chat completion 后端只有这个钩子。只补本轮的注入文本。
 */
function onAfterCombinePrompts(eventData) {
    if (!deps || !eventData || eventData.dryRun) return;
    if (!lastInjection || !lastRun?.ok) return;
    const prompt = eventData.prompt;
    if (typeof prompt !== 'string' || !prompt) return;
    channels.after_combine++;
    if (hasInjection(prompt)) return;      // 主通道已写入输入框，这里不重复
    eventData.prompt = prompt + '\n\n' + lastInjection;
}

const subscriptions = [];
function detachPipeline() {
    for (const off of subscriptions.splice(0)) {
        try { off(); } catch (_) { /* host already detached */ }
    }
}

export function installPipeline(bus, eventTypes) {
    detachPipeline();
    // 先挂拦截器 —— 与事件总线无关，哪怕下面全部失败，宿主也能在生成时找到它。
    globalThis.woaGenerateInterceptor = woaGenerateInterceptor;
    if (!bus) {
        console.warn('[WOA] 事件总线不可用：只注册了拦截器，地图信号与尾框刷新会失效');
        return;
    }
    const ET = eventTypes ?? {};
    /** 单个事件订阅失败不得影响其它订阅（宿主版本差异是常态）。 */
    const on = (name, fn) => {
        if (!name || typeof fn !== 'function') return;
        try {
            const off = bus.on(name, fn);
            subscriptions.push(typeof off === 'function' ? off : () => bus.off?.(name, fn));
        } catch (e) { console.warn('[WOA] 订阅失败：' + name, e); }
    };
    on(ET.MESSAGE_RECEIVED, onMessageReceived);
    // 快速模式主触发：正文落楼即起轮次链（链内先等变量更新，再跑地图 → 基础任务）
    on(ET.MESSAGE_RECEIVED, onAssistantMessage);
    on(ET.CHARACTER_MESSAGE_RENDERED, scheduleRender);
    on(ET.USER_MESSAGE_RENDERED, scheduleRender);
    on(ET.MESSAGE_UPDATED, scheduleRender);
    // 删楼层 / 改楼层 / swipe 之后，触发楼层的「是否已经回复过」要重算。
    // 先注册统一重绘，再清除楼层去重状态。scheduleRender 自带合并，删楼层不会重复重画。
    on(ET.MESSAGE_DELETED, scheduleRender);
    on(ET.MESSAGE_DELETED, resetChainClaim);
    on(ET.MESSAGE_EDITED, scheduleRender);
    on(ET.MESSAGE_EDITED, resetChainClaim);
    on(ET.MESSAGE_SWIPED, scheduleRender);
    on(ET.MESSAGE_SWIPED, resetChainClaim);
    on(ET.MESSAGE_SWIPE_DELETED, scheduleRender);
    on(ET.MESSAGE_SWIPE_DELETED, resetChainClaim);
    on(ET.MORE_MESSAGES_LOADED, scheduleRender);
    on(ET.GENERATION_ENDED, scheduleRender);
    // 快速模式兜底：宿主没发 MESSAGE_RECEIVED 时仍能起链（按正文去重）
    on(ET.GENERATION_ENDED, onGenerationEnded);
    // 变量门闸：订阅 MVU 的 mag_variable_update_started / _ended
    try { installVarGate(bus); } catch (e) { console.warn('[WOA] 变量门闸安装失败', e); }
    on(ET.CHAT_CHANGED, () => {
        resetSceneQueue();
        resetChainClaim();
        deps?.invalidateStateCache?.();
        // 切聊天后上一轮的触发凭据作废，避免加载新聊天时误维护
        lastInjection = '';
        lastRun = null;
        pendingTurn = null;
        claimedKey = null;
        lastUserTurn = null;
        lastMaintKey = '';
        scheduleRender();
        // 桥接条目写在「角色卡世界书」里，换聊天 / 角色后需重新校验；面板开着则刷新两页
        try { invalidateBridgeCache(); } catch (_) { /* noop */ }
        try { deps?.onChatChanged?.(); } catch (_) { /* noop */ }
    });
    // 主通道：Generate() 在组装 prompt 前 await 发出，监听器被 await —— 真正能阻塞的钩子
    on(ET.GENERATION_AFTER_COMMANDS, onAfterCommands);
    // 副通道 A：chat completion 请求数组组装完成
    on(ET.CHAT_COMPLETION_PROMPT_READY, onPromptReady);
    // 副通道 B：纯文本补全的整段 prompt 组装完成
    on(ET.GENERATE_AFTER_COMBINE_PROMPTS, onAfterCombinePrompts);
    installDomObserver();
    // §15 世界书实发集：订阅宿主本轮激活条目；缺失时自动降级。
    try { installWorldbookActivation({ on }, ET); } catch (e) { console.warn('[WOA] 世界书激活集订阅失败', e); }
    // 楼层删除 / 编辑 / swipe 数据回滚（事件 + MutationObserver 双保险）。
    try { installRollback(bus, ET, deps); } catch (e) { console.warn('[WOA] 回滚监听安装失败', e); }
    console.info('[WOA] 管线已安装（v1.5.1 · 快速维护 + 慢速前置 双模式）');
}

export function teardownPipeline() {
    resetSceneQueue();
    resetChainClaim();
    detachPipeline();
    try { teardownVarGate(); } catch (_) { /* noop */ }
    if (observer) { observer.disconnect(); observer = null; }
    if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
    teardownRollback();     // 撤销删楼层回滚的事件监听 / MutationObserver / 计时器
    clearThinking();        // 兜底移除可能残留的顶部「世界助手正在思考中」提示
    disabledCleaned = false;
    claimedKey = null;
    pendingTurn = null;
    lastInjection = '';
    lastRun = null;
    lastDeliver = '';
    stageCache = { text: '', at: 0, mapKey: '', writes: 0 };
    lastUserTurn = null;
    lastMaintKey = '';
    isMaintaining = false;
    pendingMaintain = null;
    maintainPromise = null;
    maintenance.running = false;
    maintenance.lastOk = null;
    maintenance.lastError = '';
    maintenance.lastDurationMs = 0;
    maintenance.lastAt = 0;
    maintenance.queued = 0;
    maintenance.done = 0;
    channels.after_commands = 0;
    channels.interceptor = 0;
    channels.prompt_ready = 0;
    channels.after_combine = 0;
    delete globalThis.woaGenerateInterceptor;
}

// 模块一加载就挂上，不等 boot()：宿主第一次生成时就找得到它。
// 函数声明会提升，这里引用的是上面导出的那个函数；boot() 里还会再挂一次（幂等）。
if (typeof globalThis !== 'undefined') {
    globalThis.woaGenerateInterceptor = woaGenerateInterceptor;
}

export default {
    configurePipeline,
    woaGenerateInterceptor,
    getPipelineDiag,
    handleMapSignal,
    coldStartGenerate,
    leaveFacilityNow,
    manualCalibrate,
    manualMaintain,
    getStageText,
    rewriteStagePrompt,
    installPipeline,
    teardownPipeline,
};
