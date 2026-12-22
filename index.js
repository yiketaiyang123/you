/**
 * index.js — 世界优化助手 · 生命周期入口（唯一的 ESM 入口）
 * ============================================================================
 * manifest.json 的 js 字段只指向本文件；其余模块通过 ESM 相对导入加载。
 * （TT 的 manifest.js/css 显式只接受 string 或单元素 string[]，且 JS 作为
 *   <script type="module"> 注入，因此必须单入口 + 相对导入。）
 *
 * 启动顺序：
 *   等宿主就绪 -> 探测能力 -> 初始化存储 -> 恢复并归一化设置（含桥接注入方式）
 *   -> 注册渲染钩子（隐藏 MAP_SIGNAL 注释）
 *   -> 注入 globalThis.woaGenerateInterceptor 并安装事件管线
 *   -> 挂载 UI 主壳（聊天框旁入口 / 地图页工作台 / 设置页 / 首次引导页）
 *   -> 挂载楼层尾框
 *
 * v1.2.0：小地图不再是独立弹窗，而是「地图页工作台」的封闭态视图；
 *   管线的 refreshMinimap(force) 由本入口转发给地图页（force 且处于封闭场景时
 *   自动打开面板并切到地图页，立即呈现）。
 *
 * 停用清理：WOA.teardown() 会撤销管线事件、楼层回滚监听、DOM 观察器、
 *   UI 主壳（入口按钮 / 面板 / 引导页 / 浮层）、顶部「思考中」提示与全局拦截器
 *   （同时保证单文件打包不被 tree-shake 掉）。
 *
 * 【零静态宿主依赖】所有宿主 API 都由 core/st_adapter.js 运行时探测，
 * 因此同一份代码可在官方 SillyTavern 1.18+/1.19+ 与 TauriTavern(含 Android) 运行。
 */

import {
    waitForHostReady,
    getHost,
    installSignalCommentHook,
    setWorldbookRules,
    getWorldbookFilterMode,
    EVENT_TYPES,
    // 战报自动回灌：判空、判生成中、真正发出，都用宿主同一条路
    hasSendTextareaInput,
    isHostGenerating,
    sendUserMessage,
    getLastCharacterMessage,
} from './core/st_adapter.js';
import * as storage from './core/storage_manager.js';
import { DEFAULT_SETTINGS } from './core/api_client.js';
import { normalizeState } from './core/state_machine.js';
import { getFixedPack } from './src/rules.js';
import { repairProtectedEntries } from './core/worldbook.js';
import { setActiveSettings } from './prompts/index.js';
import { clearThinking } from './ui/thinking.js';
import { mountOrb, teardownOrb, getOrbDiag } from './ui/orb.js';
import { normalizeUiSettings } from './core/task_settings.js';
import { getTranscript } from './core/transcript.js';
import { keepBridge, setBridgeMode, getBridgePref, getBridgeMode, getBridgeInfo } from './core/bridge_entry.js';
import {
    configurePipeline,
    installPipeline,
    teardownPipeline,
    leaveFacilityNow,
    woaGenerateInterceptor,
    getPipelineDiag,
    manualCalibrate,
    manualMaintain,
    getStageText,
} from './core/pipeline_interceptor.js';
import {
    initTailAndMinimap,
    renderTail,
    refreshMinimap,
    resolveBattleTriggerFloor,
} from './ui/tail_and_minimap.js';
import {
    installItemLink,
    executeAction as executeItemAction,
    getSnapshot as getItemSnapshot, selectCompanion, companionSnapshot,
    resync as resyncItems,
    consumeByName,
    getItemLinkDiag,
    getKeeper,
    getMvu,
    heroKeyOf,
    startMvuWatch,
    stopMvuWatch,
    resetItemLink,
    probeMvu,
    getMvuWatchDiag,
} from './core/item_link.js';
import {
    installCharacterLink,
    resetCharacterLink,
    loadCharacterSheet,
    refreshCharacterSheet,
    updateCharacterSheet,
    getCharacterSheet,
    getCharacterSheetDiag,
} from './core/character_sheet_link.js';
import {
    installCraftLink,
    craftNow,
    precheck as precheckCraft,
    listRecipes,
    getRecipe,
    deleteRecipe,
    getCraftDiag,
    setCraftReportMode,
    resetCraftLink,
    craftTables,
    listSkills,
} from './core/craft_link.js';
import {
    configureActionBridge,
    installActionBridge,
    performAction,
    pendingActions,
    getActionBridgeDiag,
} from './core/action_bridge.js';
import {
    installCombatLink, heroFighter, suggestEnemy,
    pendingEncounter, dropPendingEncounter, feedSignal,
    getBoard, setBoard, hydrateBoard, restorePending, persistPending, isBattling,
    isLegacyAutoFleeBoard,
    partyFighters, suggestAlly, resetCombatLink,
    startBattleV7, startPendingBattleV7, startTestBattleV7, getBattleStateV7, isBattlingV7,
    isTestBattleV7,
    heroV7, cardsV7, playCardV7, skipV7, autoV7, setV7Focus, setV7Tactic,
    setV7Support, reorderV7, statV7, intentsV7, aurasV7,
    finishBattleV7, abortBattleV7, getV7Diag, stepAIV7,
} from './core/combat_link.js';
import { findLegacyFleeTriggerInChat, setPendingEncounter } from './core/battle_signal.js';
import {
    installInjector, teardownInjector, getInjectorDiag, flush as flushInjections,
    queueSection, peekPending, pendingCount, compose as composeInjection,
} from './core/injector.js';
import { autoSendReport, getAutoReportDiag, decideAutoReport } from './core/auto_report.js';
import {
    mountSettingsPanel, teardownShell, openPanel, isPanelOpen, switchTab, refreshAll,
} from './ui/settings_panel.js';
import { refreshMap, teardownMap } from './ui/map_page.js';
import { showText } from './ui/shell.js';
import {
    openBattleStage, closeBattleStage, isBattleStageOpen, refreshBattleStage, teardownBattleStage,
} from './ui/battle_stage.js';
import { ensureHideRule } from './ui/hide_injection.js';
import { teardownCombatLab } from './ui/combat_lab.js';
import {
    installBattleLog, loadBattleRecords, listBattleRecords, clearBattleRecords,
} from './core/battle_log.js';

const VERSION = '2.23.1';

let settings = { ...DEFAULT_SETTINGS };
let stateCache = null;
let currentScope = null;
let toastTimer = null;
let booted = false;
let shellCtx = null;      // UI 主壳上下文（挂载后由 mountSettingsPanel 返回）

function getCtx() {
    return getHost()?.getContext?.() ?? {};
}

function resolveScope() {
    return storage.chatScope(getCtx());
}

async function getSettings() {
    return settings;
}

/**
 * 归一化设置（v1.2.0 设置页新增字段由 normalizeUiSettings 兜底），
 * 并深度合并嵌套的 customPrompts，避免设置面板只提交部分任务时丢掉其它任务的值；
 * 最后把桥接注入方式同步到 bridge_entry 模块状态。
 */
/** 本次启动是否迁移过旧协议稿（迁移结果要落盘一次）。 */
let bridgeMigrated = false;

function finalizeSettings(s) {
    const out = normalizeUiSettings(s);
    out.customPrompts = {
        ...DEFAULT_SETTINGS.customPrompts,
        ...(s?.customPrompts ?? {}),
    };
    // 遗留协议稿迁移：旧版本没有 bridgeTextCustom 标记，bridgeText 里存的可能是
    // 「旧的内置稿」。那会让这台设备永远停在旧协议（不升级、也看不到新加的战斗段）。
    // 这里把它挪到 bridgeTextLegacy 保留，正文回到当前内置版；玩家可在设置页一键找回。
    const stale = String(out.bridgeText ?? '').trim();
    if (stale && out.bridgeTextCustom !== true) {
        out.bridgeTextLegacy = stale;
        out.bridgeText = '';
        out.bridgeTextCustom = false;
        bridgeMigrated = true;
        try { console.info('[WOA] 检测到旧版桥接协议正文，已迁移到「旧稿」并恢复为当前内置协议'); } catch (_) { /* noop */ }
    }
    setBridgeMode(out.bridgeMode);
    return out;
}

async function saveSettings(s) {
    settings = finalizeSettings(s);
    setActiveSettings(settings);
    setWorldbookRules(settings.worldbookByTask);
    await storage.saveSettings(settings);
    // 注入块显示开关即时生效（只改渲染，不影响发给正文 AI 的内容）
    try { ensureHideRule(settings.hideInjection !== false); } catch (e) { console.warn('[WOA] 隐藏规则同步失败', e); }
}

/**
 * 地图页工作台刷新（由管线经 ui/tail_and_minimap.js 的 refreshMinimap 转发）。
 * @param {boolean} force 进入封闭场景 / 命中存档时为 true：
 *   处于封闭场景 → 面板未开则打开并切到地图页，立即呈现封闭地图；
 *   回到开放场景 → 面板未开则保持收起（对应旧弹窗「收起」）。
 */
async function refreshWorkbench(force = false) {
    if (!shellCtx) return;
    try { await refreshMap(shellCtx); } catch (e) {
        console.warn('[WOA][ui] 地图页刷新失败', e);
        return;
    }
    if (!force) return;
    let closed = false;
    try { closed = normalizeState(await getState()).scene_mode === 'CLOSED'; } catch (_) { /* noop */ }
    if (!closed) return;
    if (isPanelOpen()) switchTab('map');
    else openPanel('map');
}

/** 尾框「查看小地图」按钮：打开面板的地图页。 */
function openWorkbench() {
    if (isPanelOpen()) switchTab('map');
    else openPanel('map');
}

/** 旧版接管可能误关 MVU 变量规则；每聊天只自动修一次，修复后下轮变量即可恢复。 */
async function repairMvuIfNeeded(scope) {
    const sc = scope || (() => { try { return storage.chatScope(getCtx()); } catch (_) { return ''; } })();
    if (!sc || sc === lastRepairScope) return { repaired: 0 };
    lastRepairScope = sc;
    try {
        const r = await repairProtectedEntries(getCtx());
        if (r && r.repaired) {
            console.info('[WOA] 已恢复 ' + r.repaired + ' 条被误关的 MVU 变量规则');
            try { toast('已恢复 MVU 变量规则，下一轮正文更新后变量会重新写入', 'ok'); } catch (_) { /* noop */ }
        }
        return r || { repaired: 0 };
    } catch (e) {
        console.warn('[WOA] 恢复 MVU 变量规则失败', e);
        return { repaired: 0, error: String(e?.message ?? e) };
    }
}

/** 切换聊天后：面板开着就刷新两个页面（收发全文 / 地图按聊天隔离）。 */
function onChatChanged() {
    // 聊天一换，物品/生产/战斗的 store、salt、配方缓存都必须跟着换。
    // 以前只在 !itemMounted 时补挂，第一次挂上后切聊天仍读写上一个聊天的 scope。
    let sc = '';
    try { sc = storage.chatScope(getCtx()); } catch (_) { /* noop */ }
    if (settings?.enabled) {
        keepBridge(settings).catch(e => console.warn('[WOA] 切换聊天后同步协议失败', e));
    }
    if (sc && sc !== itemScope) {
        teardownBattleStage();
        try { resetItemLink(); } catch (_) { /* noop */ }
        try { resetCraftLink(); } catch (_) { /* noop */ }
        try { resetCombatLink(); } catch (_) { /* noop */ }
        try { resetCharacterLink(); } catch (_) { /* noop */ }
        itemMounted = false;
        craftMounted = false;
        combatMounted = false;
        characterSheetMounted = false;
        itemScope = sc;
    }
    if (!itemMounted && hostRef) {
        try { mountItemLink(hostRef).catch(() => { /* noop */ }); } catch (_) { /* noop */ }
    }
    // 先把旧版误关的变量规则恢复；MVU 有数据后 remount/refresh 才能读到。
    try { repairMvuIfNeeded(sc); } catch (_) { /* noop */ }
    // 战牌与待战按聊天隔离：切过来要重新读，否则会沿用上一个聊天的战斗状态。
    try {
        const sc2 = storage.chatScope(getCtx());
        hydrateBattle(sc2).then(() => { try { renderTail(); } catch (_) { /* noop */ } }).catch(() => { /* noop */ });
    } catch (_) { /* noop */ }
    // 静态物品/生产协议由设置页的独立开关控制；这里不再用快照覆盖玩家选择。
    try { if (isPanelOpen()) refreshAll(); } catch (_) { /* noop */ }
}

async function getState() {
    const scope = resolveScope();
    if (scope !== currentScope || !stateCache) {
        stateCache = normalizeState(await storage.loadState(scope));
        currentScope = scope;
    }
    return stateCache;
}

async function saveState(s) {
    const scope = resolveScope();
    currentScope = scope;
    stateCache = normalizeState(s);
    await storage.saveState(scope, stateCache);
}

function invalidateStateCache() {
    stateCache = null;
    currentScope = null;
}

function toast(msg, type = 'info') {
    let el = document.querySelector('.woa-toast');
    if (!el) {
        el = document.createElement('div');
        document.body.appendChild(el);
    }
    el.className = 'woa-root woa-toast' +
        (type === 'err' ? ' woa-toast-err' : (type === 'ok' ? ' woa-toast-ok' : ''));
    el.textContent = String(msg);
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        if (el.parentNode) el.parentNode.removeChild(el);
        toastTimer = null;
    }, 4500);
}

/**
 * 收战 + 战报自动回灌（P2-7）。
 *
 * finishBattleV7() 只把战报放进注入队列，而队列的落点是「最后一条玩家消息」——
 * 所以原先打完不说话，战报就一直躺着。这里补上缺的那一环：由插件自己发一条
 * 最短的用户消息，战报贴在它后面一起发出去，正文 AI 随即接写。
 *
 * 发不出去也不吞战报：所有「不发」的理由都带一句可读说明回给 UI。
 * UI 与调试接口共用本函数，避免两条路走出两种行为。
 */
/** 战斗页要按这个开关决定收战提示怎么写。 */
function combatAutoEnabled() {
    return settings.combatAutoReport !== false;
}

function finishWithReportV7(opts) {
    const r = finishBattleV7(opts);
    if (!r || !r.ok) return r;
    // 战果牌先钉在当前最后一条 AI 楼层；之后每来一条新的 AI 叙事再跟着前移。
    // 楼层被删 / 重新生成时，牌面就能凭这个锚点判断旧战果已经失效。
    if (!r.test) {
        try {
            const last = getLastCharacterMessage();
            const b = getBoard();
            if (last && b && b.kind === 'result') {
                setBoard({ ...b, floor: last.id, sendDate: last.sendDate ?? null });
            }
        } catch (_) { /* noop */ }
    }
    if (!r.queued) {
        r.auto = { ok: false, reason: 'no-pending', note: '没有待发战报（本次未入队）' };
        return r;
    }
    r.auto = autoSendReport({
        enabled: settings.combatAutoReport !== false,
        pending: () => pendingCount() > 0,
        generating: () => isHostGenerating(),
        inputDirty: () => hasSendTextareaInput(),
        send: (text) => sendUserMessage(text),
    });
    return r;
}

/**
 * 玩家没点交战牌就直接发言 → 视为逃跑（不再掷骰、不再清待战）。
 *
 * 交战牌固定挂在触发楼层；只要触发楼层后面又出现了消息，牌就进入「逃跑」态，
 * 删掉回复、回到触发楼层时重新变回「进入战斗」。
 * 这里只负责：
 *   1. 把「视为逃跑」写进玩家这一轮消息（让正文 AI 知道没进入战斗）；
 *   2. 触发一次重画，让牌面尽快切到「逃跑」。
 */
function maybeAutoFlee(sentIndex) {
    if (settings.modules && settings.modules.COMBAT_SYSTEM === false) return { ok: false, reason: 'off' };
    const p = pendingEncounter();
    if (!p || !Array.isArray(p.enemies) || !p.enemies.length) return { ok: false, reason: 'no-signal' };
    if (isBattling() && !isTestBattleV7()) return { ok: false, reason: 'in-battle' };
    const floor = Number.isInteger(p.floor) ? p.floor : -1;
    const chat = getCtx()?.chat;
    const last = Array.isArray(chat) ? chat.length - 1 : -1;
    const hasSentIndex = sentIndex !== undefined && sentIndex !== null && Number.isFinite(Number(sentIndex));
    const sent = hasSentIndex ? Number(sentIndex) : last;
    if (floor < 0 || sent <= floor) return { ok: false, reason: 'not-after' };

    // 只给「触发楼层后的第一条玩家消息」补逃跑说明；之后继续聊不重复贴。
    if (hasSentIndex && sent === floor + 1) {
        try {
            queueSection('battle', ['玩家没有在交战楼层点击进入战斗，直接回复，本场视为逃跑，未进入战斗。']);
        } catch (_) { /* noop */ }
        try { toast('未点击交战入口，本次战牌视为逃跑', 'warn'); } catch (_) { /* noop */ }
    }
    try { renderTail(); } catch (_) { /* noop */ }
    return { ok: true, escaped: true, already: sent !== floor + 1 };
}

/**
 * 现场诊断：现在这一秒，自动回灌会不会发、卡在哪一条闸门上。
 * 玩家问「打完为什么没自动续写」时看这一条就够了，不用翻日志。
 */
function combatAutoDiag() {
    const env = {
        enabled: combatAutoEnabled(),
        pending: pendingCount() > 0,
        generating: isHostGenerating(),
        inputDirty: hasSendTextareaInput(),
    };
    return { ...getAutoReportDiag(), ...env, probe: decideAutoReport(env) };
}

const deps = {
    // 面板右上角显示的版本号（与 manifest.json 的 version 保持一致）
    version: VERSION,
    getSettings,
    saveSettings,
    // 「可插拔」的落点：模块开关一变就立刻维护世界书条目（关战斗→协议条目当场移除），
    // 而不是等下一轮生成时由拦截器顺带维护。设置页点完开关就能看到结果。
    syncBridge: () => keepBridge(settings),
    getState,
    saveState,
    getCtx,
    invalidateStateCache,
    toast,
    // 角色页空状态要显示 MVU 探测结果（省得让玩家开 F12）
    //   必须放进 deps：ui/character_page.js 读的是 ctx.mvuDiag，
    //   只挂在控制台调试对象上它读不到（上一版就栽在这）。
    mvuDiag: () => ({ ...probeMvu(), ...getMvuWatchDiag() }),
    // 战牌：待战 / 战斗中 / 战果。刷新后由持久化恢复，不再靠内存。
    // 战斗已经分出胜负、但玩家还没在界面里收战时，牌面要显示「待结算」而不是「进行中」。
    battleBoard: () => {
        const b = getBoard();
        return b?.kind === 'fighting' && getBattleStateV7()?.over ? { ...b, over: true } : b;
    },
    // 真实的未收战战斗不许被新信号顶掉；测试战斗与正文待战互不相干。
    canQueueBattle: () => !getBattleStateV7() || isTestBattleV7(),
    /** 正文 AI 发来新的战斗信号：顶掉上一张战果牌，并把待战落盘（刷新后能回来）。 */
    onBattlePending: (sig) => {
        try {
            // 打到一半时不顶掉当前局面（测试战斗不算：它跟正文那场待战互不相干）
            if (isBattling() && !isTestBattleV7()) return;
            setBoard(null);
            // 存内存里的完整待战（含 floor / sendDate / raw 锚点），不要只存解析结果。
            persistPending(pendingEncounter() || sig);
        } catch (_) { /* noop */ }
    },
    // 战果牌跟着最新 AI 叙事走，同时把锚点移到那一楼；锚定楼层被删/重生成后牌面失效。
    onBattleResultMessage: (msg) => {
        try {
            if (!msg || !Number.isInteger(msg.id)) return;
            const b = getBoard();
            if (!b || b.kind !== 'result' || b.test) return;
            const chat = Array.isArray(getCtx().chat) ? getCtx().chat : [];
            // 旧锚点楼层已经被删 / 被重新生成：先清掉旧战果，不能把它挪到新楼上“续命”。
            if (resolveBattleTriggerFloor(b, chat) < 0) { setBoard(null); return; }
            const date = msg.sendDate ?? null;
            if (b.floor === msg.id && (b.sendDate ?? null) === date) return;
            setBoard({ ...b, floor: msg.id, sendDate: date });
        } catch (_) { /* noop */ }
    },
    clearBattleResult: () => {
        try {
            const b = getBoard();
            if (b && b.kind === 'result' && !b.test) setBoard(null);
        } catch (_) { /* noop */ }
    },
    showBattleReport: () => {
        const b = getBoard();
        if (!b || !b.report) { toast('还没有战报可看', 'warn'); return; }
        try { showText('战报 · ' + (b.outcome || '战斗结束'), b.report, { copyable: true }); }
        catch (_) { toast('战报：' + String(b.report).slice(0, 80), 'warn'); }
    },
    // 战斗记录（只读回顾，战报页用）
    battleRecords: () => listBattleRecords(),
    clearBattleRecords: () => clearBattleRecords(),
    renderTail,
    refreshMinimap,
    refreshWorkbench,
    openWorkbench,
    onChatChanged,
    leave: leaveFacilityNow,
    // 交战牌点下去就是这里：开战 + 打开对战全屏层（准备阶段）
    openBattle: () => {
        const live = getBattleStateV7();
        const resume = live && !isTestBattleV7();
        const r = resume ? { ok: true, state: live } : startPendingBattleV7();
        if (!r.ok) {
            const M = {
                'no-signal': '没有待战信号（可能已经开过战了）',
                'no-hero': '还没读到角色数据（MVU 未就绪），无法进入战斗',
                'no-enemies': '敌人数据为空，无法进入战斗',
                'in-test': '正在打测试战斗：先在对战界面里收战或放弃，再接正文这场遭遇',
            };
            toast(M[r.reason] || ('无法进入战斗：' + (r.reason || '未知原因')), 'err');
            return r;
        }
        renderTail();
        try {
            const opened = openBattleStage(shellCtx, { note: '关掉只是收起界面，战斗不会丢' });
            if (!opened?.ok) throw new Error(opened?.reason || 'stage');
        } catch (error) {
            console.warn('[WOA] 打开对战层失败', error);
            toast('战斗已保留，请点战牌重新进入', 'err');
            return { ok: false, reason: 'stage' };
        }
        if (resume) return r;
        toast('进入战斗准备：' + (r.state?.enemies?.length || 0) + ' 名敌人', 'ok');
        return r;
    },
    // 对战界面（独立全屏层）：只有交战牌与设置页「战斗测试」会打开它
    openBattleStage: (opts) => openBattleStage(shellCtx, opts || {}),
    closeBattleStage: () => closeBattleStage(),
    isBattleStageOpen: () => isBattleStageOpen(),
    refreshBattleStage: () => refreshBattleStage(),
    // 角色页（v1.8）：只读快照 + 写操作，与 API 完全同一条路
    items: {
        mounted: () => itemMounted,
        snapshot: getItemSnapshot, selectCompanion, companionSnapshot,
        act: performAction,
    },
    // 角色页的插件影子状态：UI 只读这里；MVU 只是导入来源与原生状态栏镜像。
    characterSheet: {
        get: () => getCharacterSheet(),
        refresh: () => refreshCharacterSheet(),
        update: (patch) => updateCharacterSheet(patch),
        diag: () => getCharacterSheetDiag(),
        mounted: () => characterSheetMounted,
    },
    // 战斗页（v7）：真实对战页只走这一组
    combatV7: {
        mounted: () => combatMounted,
        state: () => getBattleStateV7(),
        isTest: () => isTestBattleV7(),
        start: (o) => startBattleV7(o),
        startTest: (o) => startTestBattleV7(o),
        startFromSignal: (o) => startPendingBattleV7(o),
        cards: () => cardsV7(),
        play: (card, targets) => playCardV7(card, targets),
        skip: () => skipV7(),
        auto: () => autoV7(),
        stepAI: () => stepAIV7(),
        focus: (id) => setV7Focus(id),
        tactic: (t) => setV7Tactic(t),
        support: (allyId, targetId) => setV7Support(allyId, targetId),
        reorder: (id, dir) => reorderV7(id, dir),
        stat: () => statV7(),
        intent: () => intentsV7(),
        domain: () => aurasV7(),
        finish: (o) => finishWithReportV7(o),
        abort: () => abortBattleV7(),
        hero: () => heroV7() || heroFighter(),
        // 单位来源：卡内队友（MVU 读）与临时友方（AI 生成，需夹紧）
        party: () => partyFighters(),
        suggest: (spec) => suggestEnemy(spec),
        ally: (spec) => suggestAlly(spec),
        room: () => currentRoomInfo(),
        diag: () => getV7Diag(),
        // 战报自动回灌：autoReport() 回答「现在会不会发、卡在哪条闸门」
        autoReport: () => combatAutoDiag(),
        autoEnabled: () => combatAutoEnabled(),
        // 战牌状态：board() 读；board(rec) 写（'result' 可直接预览战果牌）
        board: (v) => (v === undefined ? getBoard() : setBoard(v)),
        // 手动按「直接回复」规则标记逃跑（不丢弃待战；删回复后入口会恢复）
        flee: () => maybeAutoFlee(),
        // 正文 AI 的待战信号（BATTLE_SIGNAL）
        signal: () => pendingEncounter(),
        clearSignal: () => dropPendingEncounter(),
        feedSignal: (t) => feedSignal(t),
    },
    craft: {
        mounted: () => craftMounted,
        precheck: precheckCraft,
        make: craftNow,
        skills: listSkills,
        recipes: listRecipes,
        recipe: getRecipe,
        drop: deleteRecipe,
        tables: craftTables,
    },
};

/** 停用插件时清理所有监听 / 观察器 / UI / 提示，避免残留（可从控制台执行 WOA.teardown()）。 */
let detachFlee = null;
function teardown() {
    try { detachFlee?.(); } catch (_) { /* noop */ }
    detachFlee = null;
    teardownInjector();
    try { teardownPipeline(); } catch (e) { console.warn('[WOA] 停用清理失败', e); }
    try { teardownBattleStage(); } catch (e) { console.warn('[WOA] 对战层清理失败', e); }
    try { teardownCombatLab(); } catch (e) { console.warn('[WOA] 战斗测试页清理失败', e); }
    try { teardownShell(); } catch (e) { console.warn('[WOA] UI 清理失败', e); }
    try { teardownOrb(); } catch (e) { console.warn('[WOA] 悬浮球清理失败', e); }
    try { teardownMap(); } catch (e) { /* noop */ }
    shellCtx = null;
}

// ---------------------------------------------------------------------------
// 物品接管（v1.6.0）
//   A 路线：只读写 主角.{背包,装备,技能} 与 上限.额外，不碰 schema、不碰 _基础。
//   UI 动作走 performAction()：先改数据 → 再把「发生了什么」附加到本轮 prompt。
// ---------------------------------------------------------------------------
let itemStore = {};
let itemMounted = false;
let itemScope = '';
let lastRepairScope = '';
let hostRef = null;        // 宿主引用（切聊天时补挂物品要用）
let combatV7Store = null;
/** 战牌状态：{kind:'pending'|'fighting'|'result', ...}（持久化，刷新后要能恢复） */
let combatBoard = null;
let combatMounted = false;
let craftStore = {};
let craftMounted = false;
let characterSheetMounted = false;

function itemSalt() {
    const ctx = getCtx();
    const chid = ctx.characterId ?? ctx.this_chid ?? ctx.chid;
    const ch = Array.isArray(ctx.characters) ? ctx.characters[chid] : null;
    return String(ch?.name || ctx.name2 || 'unknown');
}

/** 读回本聊天的战牌与待战（不依赖 MVU：没 MVU 时战牌也要在）。 */
async function hydrateBattle(scope) {
    let boardRec = null;
    let pendingRec = null;
    try { boardRec = (await storage.read(scope, 'battle_board')) || null; } catch (_) { boardRec = null; }
    try { pendingRec = (await storage.read(scope, 'battle_pending')) || null; } catch (_) { pendingRec = null; }

    // 旧版本把「没点交战牌直接回复 → 逃跑成功」写成了跟随楼层的战果牌，同时清掉了待战。
    // 新规则下这不是战报，而是触发楼层上的「逃跑」态；用聊天里最后一条信号把待战找回来，
    // 玩家删掉回复、回到触发楼层后还能变回「进入战斗」。找不到信号就只清掉这张旧战果牌。
    if (isLegacyAutoFleeBoard(boardRec)) {
        try {
            if (!pendingRec) {
                const chat = Array.isArray(getCtx().chat) ? getCtx().chat : [];
                const hit = findLegacyFleeTriggerInChat(chat, getFixedPack());
                pendingRec = hit
                    ? setPendingEncounter(hit.sig, hit.message.mes, {
                        floor: hit.index,
                        sendDate: hit.message.send_date ?? null,
                    })
                    : null;
            }
            boardRec = null;
            try { await storage.write(scope, 'battle_board', null); } catch (_) { /* noop */ }
            try { await storage.write(scope, 'battle_pending', pendingRec); } catch (_) { /* noop */ }
        } catch (_) { /* 迁移失败就按原样恢复 */ }
    }

    // 旧版战果牌没有楼层锚点，无法判断它对应的是哪一层叙事；删楼层 / 重发后它还会跟着
    // 新叙事走。这里直接清掉这类旧牌（战斗记录仍在战报页），避免旧战果借尸还魂。
    if (boardRec && boardRec.kind === 'result' && boardRec.test !== true
        && !Number.isInteger(boardRec.floor) && boardRec.sendDate == null) {
        try {
            boardRec = null;
            try { await storage.write(scope, 'battle_board', null); } catch (_) { /* noop */ }
        } catch (_) { /* noop */ }
    }

    combatBoard = boardRec;
    hydrateBoard(combatBoard);
    try { restorePending(pendingRec); } catch (_) { /* noop */ }
    try {
        combatV7Store = (await storage.read(scope, 'combat_v7')) || null;
    } catch (_) { combatV7Store = null; }
}

async function mountItemLink(host) {
    /**
     * 真正挂载一次。返回是否成功。
     *
     * 为什么包成函数：MVU 是角色卡脚本在「进入会话后」才注入的，而插件在页面
     * 加载时就跑完了。1.19 把扩展激活提前到 hooks.activate 之后，这个时间差
     * 变成了必然失败 —— 面板会一直显示「未检测到 MVU」。
     * 所以查不到不是终点，只是「还没到时候」，交给 startMvuWatch 继续等。
     */
    const tryMount = async (fromWatch) => {
        // scope 必须在真正挂载时算：等待 MVU 的这 1 分钟里，玩家可能已经切了聊天。
        const scope = storage.chatScope(getCtx());
        try { itemStore = (await storage.read(scope, 'itemkeeper')) || {}; } catch (_) { itemStore = {}; }

        const link = installItemLink({
            bus: host.bus,
            load: () => itemStore,
            save: (v) => {
                itemStore = v;
                try { storage.write(scope, 'itemkeeper', v); } catch (_) { /* noop */ }
            },
            getSalt: itemSalt,
            // 传函数不传快照：玩家重新解析世界规则后，新物品立刻按新刻度锻造，
            // 老物品因为有生成快照，不会被重算。
            getPack: () => getFixedPack(),
            onReconcile: () => {
                try {
                    Promise.resolve(refreshCharacterSheet())
                        .then(() => { try { refreshItemViews(); } catch (_) { /* noop */ } })
                        .catch(() => { try { refreshItemViews(); } catch (_) { /* noop */ } });
                } catch (_) { try { refreshItemViews(); } catch (_) { /* noop */ } }
            },
        });

        if (!link.ok) {
            if (link.reason === 'no-data') {
                console.info('[WOA] 找到 MVU 对象（' + ((link.emptyHits || []).join(' / ') || '未知')
                    + '）但读不到变量，转入等待；进入角色会话后会自动接上');
            }
            return false;
        }

        configureActionBridge({ execute: executeItemAction });
        installActionBridge(host.bus, host.eventTypes ?? EVENT_TYPES);
        itemMounted = true;
        itemScope = scope;
        console.info('[WOA] 物品接管已启用（' + (link.mode || '') + (fromWatch ? ' · 等待后接入' : '') + '）');

        // 角色影子状态：先读本聊天存档；没有就由当前 MVU 导入一份并落盘。
        try {
            installCharacterLink({
                load: () => storage.read(scope, 'character_sheet'),
                save: (v) => storage.write(scope, 'character_sheet', v),
                snapshot: () => getItemSnapshot(),
                scope,
            });
            await loadCharacterSheet();
            characterSheetMounted = true;
            console.info('[WOA] 角色表已载入（' + scope + '）');
        } catch (e) {
            characterSheetMounted = false;
            console.warn('[WOA] 角色表载入失败', e);
        }

        // 生产系统：契约与物品同一套（keeper + Mvu），只是多一份配方存档
        try {
            try { craftStore = (await storage.read(scope, 'craftrecipes')) || {}; } catch (_) { craftStore = {}; }
            const c = installCraftLink({
                Mvu: getMvu(),
                keeper: getKeeper(),
                salt: itemSalt(),
                reportMode: settings.craftReportMode || 'queue',
                // 属性原名要从当前卡的世界规则包来（修仙是根骨/悟性/神识）
                getPack: () => getFixedPack(),
                load: () => craftStore,
                save: (v) => {
                    craftStore = v;
                    try { storage.write(scope, 'craftrecipes', v); } catch (_) { /* noop */ }
                },
            });
            craftMounted = !!c.ok;
            console.info('[WOA] 生产系统' + (c.ok ? '已启用' : '未启用（' + c.reason + '）'));
        } catch (e) {
            console.warn('[WOA] 生产系统挂载失败', e);
        }

        // 战斗系统：数值本地算，战报走注入队列；生命在收战时一次性写回
        try {
            // 战牌状态与待战遭遇都要落盘：刷新页面后按钮要能回来
            try { combatBoard = await storage.read(scope, 'battle_board') || null; } catch (_) { combatBoard = null; }
            try { restorePending(await storage.read(scope, 'battle_pending')); } catch (_) { /* noop */ }
            const b = installCombatLink({
                loadV7: () => combatV7Store,
                saveV7: (v) => {
                    combatV7Store = v;
                    try { storage.write(scope, 'combat_v7', v); } catch (_) { /* noop */ }
                },
                boardLoad: () => combatBoard,
                boardSave: (v) => {
                    combatBoard = v;
                    try { storage.write(scope, 'battle_board', v); } catch (_) { /* noop */ }
                    try { renderTail(); } catch (_) { /* noop */ }
                },
                pendingSave: (v) => {
                    try { storage.write(scope, 'battle_pending', v); } catch (_) { /* noop */ }
                },
                snapshot: () => getItemSnapshot(),
                commit: (allies) => { try { commitCombatPools(allies); } catch (e) { /* noop */ } },
                // 收战时把本场用掉的消耗品从背包扣掉（只扣数量，效果已在战斗里结算）
                consume: (names) => { try { consumeByName(names); } catch (e) { /* noop */ } },
                // 评级表 / 层级系数 / 减伤分母都从这张卡的刻度来（修仙卡与西幻不是一套）
                getPack: () => getFixedPack(),
            });
            combatMounted = !!b.ok;
            console.info('[WOA] 战斗系统' + (b.ok ? '已启用' : '未启用'));
        } catch (e) {
            console.warn('[WOA] 战斗系统挂载失败', e);
        }
        return true;
    };

    if (await tryMount(false)) return;

    // 没查到：进入等待。角色卡加载完成、MVU 注入之后会自动接上。
    const p = probeMvu();
    console.info('[WOA] 暂未检测到 MVU（候选：' + (p.seen.length ? p.seen.join(' / ') : '无')
        + '），转入等待，最多 1 分钟；进入任意角色会话后会自动接上');
    startMvuWatch(async () => {
        if (await tryMount(true)) {
            try { refreshItemViews(); } catch (_) { /* noop */ }
        }
    }, { intervalMs: 1500, maxTries: 40 });
}

/**
 * 收战后写回生命/法力/体力。
 * 只动「当前值」，不碰「上限」——上限归装备与卡脚本，插件改了会打架。
 *
 * v2.17：只写主角一个人。队友与临时友方不在 stat_data 的主角落上，
 * 写进去会造出幽灵字段，卡脚本解析到未知键可能整楼报错。
 *
 * 写回约定（2026-12-21 真实酒馆 1.19.1 实测修复）：
 *   Mvu.replaceCurrentMvuData(e) 在 MVU bundle 与 tavern-variables 适配器里都是把 e
 *   原样交给 replaceVariables(e, {type:'message'})，要求 e 是**完整变量对象**
 *   （{ stat_data, schema, ...其它顶层键 }）。以前传的是 sd（仅 stat_data 子树），
 *   结果最新楼变量被整包替换成主角数据、stat_data 层丢失，HP 当前值也没写成 0。
 *   入参必须一直是 getCurrentMvuData() 返回的那份 data。
 *
 * 导出是为了自动回归测试（tools/test_mvu_adapter.mjs）；运行时入口是 commitCombatPools。
 */
export function writeCombatPoolsToMvu(Mvu, allies) {
    const list = allies || [];
    // 认 id 而不是「第一个 ally」：有队友之后，顺序不再是隐式约定
    const hero = list.find(a => a && a.id === 'hero')
        || list.find(a => a && a.side === 'ally');
    if (!hero) return false;
    if (!Mvu || typeof Mvu.getCurrentMvuData !== 'function') return false;
    try {
        // 读出来的是完整变量对象；下面只改 data.stat_data 里的主角当前值（同一引用）。
        const data = Mvu.getCurrentMvuData();
        const sd = data && data.stat_data;
        if (!sd || typeof sd !== 'object') return false;
        // 角色层用结构发现：换一张把角色叫「角色数据 / 玩家信息」的卡也能写回去
        const hk = heroKeyOf(sd);
        const who = (hk && sd[hk]) || sd['主角'] || sd['角色'];
        if (!who || typeof who !== 'object') return false;
        if (who['生命值'] && hero.hp) who['生命值']['当前'] = hero.hp.cur;
        if (who['法力值'] && hero.mp) who['法力值']['当前'] = hero.mp.cur;
        if (who['体力值'] && hero.sp) who['体力值']['当前'] = hero.sp.cur;
        if (typeof Mvu.replaceCurrentMvuData === 'function') {
            // 必须传完整 data（含 stat_data 与 schema 等顶层键）；传 sd 会丢 stat_data 层。
            const ret = Mvu.replaceCurrentMvuData(data);
            // 变量适配器的 replaceVariables 是异步的：吞掉拒绝，避免未处理的 Promise 拒绝。
            if (ret && typeof ret.then === 'function' && typeof ret.catch === 'function') {
                ret.catch(e => { try { console.warn('[WOA] 收战写回变量失败', e); } catch (_) { /* noop */ } });
            }
        }
        return true;
    } catch (e) { return false; }
}

/** 运行时入口：从宿主取当前 MVU 对象 / 变量适配器，把收战后的主角资源写回去。 */
function commitCombatPools(allies) {
    return writeCombatPoolsToMvu(getMvu(), allies);
}

/** 当前房间与在场敌人（战斗页建档用）。读缓存，读不到就返回空，不阻塞 UI。 */
function currentRoomInfo() {
    try {
        const st = stateCache || {};
        const map = st.current_map || null;
        const nodes = (map && Array.isArray(map.nodes)) ? map.nodes : [];
        const node = nodes.find(n => n && n.node_id === (st.current_node_id || '')) || null;
        const raw = (node && node.rpg_elements && node.rpg_elements.hostiles) || [];
        return {
            name: (node && node.name) || st.current_location || '',
            hostiles: raw
                .filter(h => h && Number(h.count) > 0)
                .map(h => ({ name: h.name, level_info: h.level_info, count: h.count })),
        };
    } catch (e) {
        return { name: '', hostiles: [] };
    }
}

/** 数据变了以后的 UI 刷新钩子（面板未开时是空操作）。 */
function refreshItemViews() {
    try { refreshAll?.(); } catch (_) { /* noop */ }
}

async function boot() {
    if (booted) return;
    booted = true;
    try {
        const host = await waitForHostReady();
        hostRef = host;
        await storage.initStorage();

        const saved = await storage.loadSettings();
        settings = finalizeSettings(saved ?? {});
        // 迁移过旧协议稿就落盘一次，否则每次启动都会重复迁移、且设置页看不到「旧稿」
        if (bridgeMigrated) { try { await saveSettings(settings); } catch (_) { /* noop */ } }
        setActiveSettings(settings);
        setWorldbookRules(settings.worldbookByTask);

        // 战牌/待战与本聊天绑定，且不依赖 MVU —— 刷新后按钮必须自己回来
        try { await hydrateBattle(storage.chatScope(getCtx())); } catch (_) { /* noop */ }
        // 战斗接线提前到启动：只装「存档 + 战牌」，此时没有角色快照，
        // 所以开战仍会被 no-hero 挡住；等 MVU 就绪后 mountItemLink 再热更新 snapshot。
        try {
            const sc = storage.chatScope(getCtx());
            try { combatV7Store = (await storage.read(sc, 'combat_v7')) || null; } catch (_) { combatV7Store = null; }
            installCombatLink({
                loadV7: () => combatV7Store,
                saveV7: (v) => { combatV7Store = v; try { storage.write(sc, 'combat_v7', v); } catch (_) { /* noop */ } },
                boardLoad: () => combatBoard,
                boardSave: (v) => {
                    combatBoard = v;
                    try { storage.write(sc, 'battle_board', v); } catch (_) { /* noop */ }
                    try { renderTail(); } catch (_) { /* noop */ }
                },
                pendingSave: (v) => { try { storage.write(sc, 'battle_pending', v); } catch (_) { /* noop */ } },
                getPack: () => getFixedPack(),
            });
        } catch (e) { console.warn('[WOA] 战斗接线未完成', e); }

        // 视觉层剥离 MAP_SIGNAL 注释（聊天文件里保留，按用户确认的零污染边界）
        await installSignalCommentHook();
        // 视觉层隐藏注入块（借用宿主正则扩展的 markdownOnly 规则：只改显示，不改发送）
        try { ensureHideRule(settings.hideInjection !== false); } catch (e) { console.warn('[WOA] 隐藏规则安装失败', e); }

        configurePipeline(deps);
        installPipeline(host.bus, host.eventTypes ?? EVENT_TYPES);

        // 未点交战牌就发言 = 视为逃跑（不掷骰、不清待战；删回复后牌会回到「进入战斗」）。
        // 必须注册在注入通道【之前】：注入器在 MESSAGE_SENT 里立即 flush，
        // 晚注册就只能排到下一轮，逃跑结果贴不到这句话上。
        try {
            const ET = host.eventTypes ?? EVENT_TYPES;
            if (host.bus && typeof host.bus.on === 'function') {
                detachFlee = host.bus.on(ET.MESSAGE_SENT || 'message_sent', (sentIndex) => {
                    try { maybeAutoFlee(sentIndex); } catch (e) { /* noop */ }
                });
            }
        } catch (_) { /* noop */ }

        // 统一注入通道（v1.7）：所有插件动作都贴到玩家消息尾部，格式一致、正则一条盖住
        try {
            const inj = installInjector({
                bus: host.bus,
                ET: host.eventTypes ?? EVENT_TYPES,
                getCtx,
            });
            console.info('[WOA] 注入通道' + (inj.ok ? '已就绪' : '不可用（' + inj.reason + '）'));
        } catch (e) { console.warn('[WOA] 注入通道安装失败', e); }

        // 战斗记录（插件页的历史，最多 20 条）
        try {
            installBattleLog({
                getScope: () => storage.chatScope(getCtx()),
                read: (sc, k) => storage.read(sc, k),
                write: (sc, k, v) => storage.write(sc, k, v),
            });
            await loadBattleRecords();
        } catch (e) { console.warn('[WOA] 战斗记录载入失败', e); }

        // 物品接管（v1.6.0）：只在 MVU 环境生效，无 MVU 时静默跳过，不影响地图功能
        try { await mountItemLink(host); } catch (e) { console.warn('[WOA] 物品接管未启用', e); }
        // 双保险：installPipeline 里已挂过；这里再确认一次并留下可检索的日志，
        // 便于在真机上判断「宿主到底找不找得到拦截器」。
        globalThis.woaGenerateInterceptor = woaGenerateInterceptor;
        console.info('[WOA] 拦截器已注册：globalThis.woaGenerateInterceptor = ' +
            typeof globalThis.woaGenerateInterceptor);
        initTailAndMinimap(deps);

        // UI 主壳：聊天框旁入口 + 地图页工作台 + 设置页 + 首次引导页（只弹一次）
        shellCtx = await mountSettingsPanel(deps);

        // 悬浮球（v2.23）：任务运行期间转圈，完成后停；点一下直接打开插件页面
        try {
            mountOrb({ onOpen: () => { try { openPanel(); } catch (e) { console.warn('[WOA][orb] 打开面板失败', e); } } });
        } catch (e) { console.warn('[WOA] 悬浮球挂载失败', e); }

        // 桥接协议由「启用」总开关驱动（引导页已移除，不再用 initialized 卡这一道）：
        // 启动即常驻一次（世界书模式下会先校验条目仍在）
        if (settings.enabled) {
            try { await keepBridge(settings); } catch (e) { console.warn('[WOA] 桥接协议常驻失败', e); }
        }

        // 地图页先吃一次当前聊天状态（面板未开也先渲染，玩家点开即是最新）
        try { await refreshMap(shellCtx); } catch (e) { console.warn('[WOA] 地图页初次渲染失败', e); }
        renderTail();

        // 供控制台排查：WOA.diag() / WOA.teardown()
        globalThis.WOA = {
            version: VERSION,
            // 地图协议 / 战斗协议各自生效在哪（世界书条目 or 提示位）。
            // 手机上排查「协议是不是旧版」不用翻世界书面板，控制台一句就够。
            bridge: () => getBridgeInfo(),
            diag: () => ({
                bridgeMode: getBridgePref(),
                ui: 'wx-shell',
                initialized: !!settings.initialized,
                host: {
                    isTT: host.isTT,
                    version: host.version,
                    isAndroid: host.isAndroid,
                    capabilities: host.capabilities,
                },
                storage: storage.getBackendInfo(),
                worldbookFilter: getWorldbookFilterMode(),
                pipeline: getPipelineDiag(),
                orb: getOrbDiag(),
                bridge: {
                    pref: getBridgePref(),
                    effective: getBridgeMode(),
                },
                settings: { ...settings, apiKey: settings.apiKey ? '***' : '' },
                scope: resolveScope(),
            }),
            getState,
            saveState,
            saveSettings,
            toast,
            // 手动工具：开放场景校准位置 / 封闭场景重跑维护 / 预览常驻状态块
            calibrate: manualCalibrate,
            maintain: manualMaintain,
            stage: getStageText,
            // 取某个任务落盘的收发原文（不经排版）：WOA.transcript('map') / ('daily') / ('filter')
            transcript: async (taskKey) => {
                const d = await getTranscript();
                const t = (d && d.tasks && d.tasks[taskKey || 'map']) || {};
                return { task: taskKey || 'map', send: t.send || '', recv: t.recv || '', sendAt: t.sendAt || 0, recvAt: t.recvAt || 0, ok: !!t.ok, meta: t.meta || '' };
            },
            stopThinking: clearThinking,
            // 手动重画楼层尾框（含交战牌）—— 排错/自验用，正常由事件驱动
            renderTail: () => renderTail(),
            // MVU 探测与等待状态（排查「未检测到 MVU」用）
            //   WOA.mvu() → { hit, seen, watching, tries, from }
            mvu: () => ({ ...probeMvu(), ...getMvuWatchDiag() }),
            // 战斗记录（只读）
            //   WOA.battles.list()  看全部记录
            //   WOA.battles.clear() 清空
            battles: {
                list: () => listBattleRecords(),
                clear: () => clearBattleRecords(),
                max: () => 20,
            },
            // 物品 / 战斗数据：UI 与调试共用同一个入口
            items: {
                mounted: () => itemMounted,
                snapshot: () => getItemSnapshot(),
                act: (a) => performAction(a),
                pending: () => pendingActions(),
                resync: () => resyncItems(),
                diag: () => ({ ...getItemLinkDiag(), bridge: getActionBridgeDiag() }),
            },
            // 生产制作（v1.6.0）：纯本地结算，正文 AI 只负责叙事
            craft: {
                mounted: () => craftMounted,
                // WOA.craft.precheck({type:'成品',industry:'锻造',quality:'稀有',name:'霜铁长剑',
                //                      materials:[{name:'霜铁锭',quality:'稀有',count:2}]}, {useSkills:['某某']})
                precheck: (spec, o) => precheckCraft(spec, o),
                // WOA.craft.make({spec, times:1, useSkills:[]}) / {dryRun:true} 预览不落地
                make: (o) => craftNow(o),
                skills: () => listSkills(),
                recipes: () => listRecipes(),
                recipe: (k) => getRecipe(k),
                drop: (k) => deleteRecipe(k),
                mode: (m) => setCraftReportMode(m),
                tables: () => craftTables(),
                diag: () => getCraftDiag(),
            },
            // v7 真实战斗页（唯一战斗通道）
            //   WOA.combatV7.start({enemies:[{name:'霜狼',level:6}]})
            //   → cards() 看牌区 → play(card, [targetId]) / skip() / stepAI() → finish()
            combatV7: {
                mounted: () => combatMounted,
                state: () => getBattleStateV7(),
                isTest: () => isTestBattleV7(),
                start: (o) => startBattleV7(o),
                startTest: (o) => startTestBattleV7(o),
                startFromSignal: (o) => startPendingBattleV7(o),
                cards: () => cardsV7(),
                play: (card, targets) => playCardV7(card, targets),
                skip: () => skipV7(),
                auto: () => autoV7(),
                stepAI: () => stepAIV7(),
                focus: (id) => setV7Focus(id),
                tactic: (t) => setV7Tactic(t),
                support: (allyId, targetId) => setV7Support(allyId, targetId),
                reorder: (id, dir) => reorderV7(id, dir),
                stat: () => statV7(),
                intent: () => intentsV7(),
                domain: () => aurasV7(),
                hero: () => heroV7() || heroFighter(),
                // 单位来源：卡内队友（读 MVU 队伍）与临时友方（AI 生成，需夹紧）
                party: () => partyFighters(),
                suggest: (spec) => suggestEnemy(spec),
                ally: (spec) => suggestAlly(spec),
                room: () => currentRoomInfo(),
                finish: (o) => finishWithReportV7(o),
                abort: () => abortBattleV7(),
                diag: () => getV7Diag(),
                // 战报自动回灌：autoReport() 回答「现在会不会发、卡在哪条闸门」
                autoReport: () => combatAutoDiag(),
                autoEnabled: () => combatAutoEnabled(),
                // 战牌状态：board() 读；board(rec) 写（'result' 可直接预览战果牌）
                board: (v) => (v === undefined ? getBoard() : setBoard(v)),
                // 手动按「直接回复」规则标记逃跑（不丢弃待战；删回复后入口会恢复）
                flee: () => maybeAutoFlee(),
                // 正文 AI 的待战信号（BATTLE_SIGNAL）
                signal: () => pendingEncounter(),
                clearSignal: () => dropPendingEncounter(),
                feedSignal: (t) => feedSignal(t),
            },
            // 统一注入队列：WOA.inject.pending() / WOA.inject.flush()
            inject: {
                pending: () => getInjectorDiag(),
                flush: () => flushInjections(),
                // 通用入队：组名见 core/injector.js 的 GROUPS
                //   craft / item / battle / attr / shop / rest / custom
                push: (group, lines) => queueSection(group, lines),
                battle: (lines) => queueSection('battle', lines),
                // 预览：当前队列拼出来长什么样（不改队列、不写消息）
                preview: (text = '（玩家原话）') => composeInjection(text, peekPending()),
            },
            // 角色页：WOA.character.open() / WOA.character.tab('craft')
            character: {
                open: () => { try { shellCtx?.gotoCharacter?.(); } catch (e) { /* noop */ } },
                tab: (t) => { try { shellCtx?.gotoCharacter?.(t); } catch (e) { /* noop */ } },
                sheet: () => getCharacterSheet(),
                sheetDiag: () => getCharacterSheetDiag(),
            },
            openPanel,
            closePanel: () => { try { shellCtx?.closePanel?.(); } catch (_) { /* noop */ } },
            teardown,
        };

        toast('世界优化助手已加载 · ' + (host.isTT ? 'TauriTavern' : 'SillyTavern') + ' ' + host.version, 'ok');
        console.info('[WOA] 启动完成（v' + VERSION + '），控制台可执行 WOA.diag() 查看诊断');
    } catch (e) {
        console.error('[WOA] 启动失败', e);
        clearThinking();
        toast('世界优化助手启动失败：' + String(e?.message ?? e), 'err');
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
    boot();
}

export default { boot, deps, teardown };
