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
} from './core/st_adapter.js';
import * as storage from './core/storage_manager.js';
import { DEFAULT_SETTINGS } from './core/api_client.js';
import { normalizeState } from './core/state_machine.js';
import { parseItemProtocol } from './src/lexicon_parse.js';
import { setActiveSettings } from './prompts/index.js';
import { clearThinking } from './ui/thinking.js';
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
} from './ui/tail_and_minimap.js';
import {
    installItemLink,
    executeAction as executeItemAction,
    getSnapshot as getItemSnapshot,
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
    installCombatLink, startBattle, act as actBattle, finishBattle,
    getBattleState, heroFighter, suggestEnemy, abortBattle, getCombatDiag, battleReport,
    heroCards, cardsOfUnit, previewDeck, planBattle, stepBattle, runRoundBattle,
    setTactic, autoDeck,
    pendingEncounter, startPendingBattle, dropPendingEncounter, feedSignal,
    getBoard, setBoard, hydrateBoard, restorePending, persistPending, attemptFlee, isBattling,
    partyFighters, suggestAlly, heroIn, resetCombatLink,
} from './core/combat_link.js';
import {
    installInjector, getInjectorDiag, flush as flushInjections,
    queueSection, peekPending, pendingCount, compose as composeInjection,
} from './core/injector.js';
import { autoSendReport, getAutoReportDiag, decideAutoReport } from './core/auto_report.js';
import {
    mountSettingsPanel, teardownShell, openPanel, isPanelOpen, switchTab, refreshAll,
} from './ui/settings_panel.js';
import { refreshMap, teardownMap } from './ui/map_page.js';
import { showText } from './ui/shell.js';
import { ensureHideRule } from './ui/hide_injection.js';
import {
    installWorldPack, ensurePack as ensureWorldPack, getPack as getWorldPack,
    setPack as setWorldPack, clearPack as clearWorldPack, getPackDiag,
    validatePack, mapAttrs, defaultPack, isBuiltinPack,
} from './core/world_pack.js';
import { extractWorldPack } from './core/world_pack_extract.js';
import {
    installLexiconStore, loadLexicon, getLexicon, setLexicon,
    clearLexicon, isLexiconReady, buildReverseMap,
} from './core/lexicon_store.js';
import { extractLexicon } from './core/lexicon_extract.js';
import {
    installBattleLog, loadBattleRecords, listBattleRecords, clearBattleRecords,
} from './core/battle_log.js';
import { keepItemBridge, removeItemBridge, getItemBridgeInfo, ITEM_BRIDGE_NAME } from './core/item_bridge.js';
import { activeModules } from './core/schema_validator.js';

const VERSION = '2.18.0';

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

/** 切换聊天后：面板开着就刷新两个页面（收发全文 / 地图按聊天隔离）。 */
function onChatChanged() {
    // 聊天一换，物品/生产/战斗的 store、salt、配方缓存都必须跟着换。
    // 以前只在 !itemMounted 时补挂，第一次挂上后切聊天仍读写上一个聊天的 scope。
    let sc = '';
    try { sc = storage.chatScope(getCtx()); } catch (_) { /* noop */ }
    if (hostRef && sc && sc !== itemScope) {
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
    // 世界规则包【不】在这里自动解析。
    // 它是战斗 / 物品 / 生产的前置任务，地图探索用不到；进聊天就调一次纯属浪费 token。
    // 正确时机是玩家在设置里激活战斗或物品模块时，由插件询问、玩家同意后才调一次。
    // 战牌与待战按聊天隔离：切过来要重新读，否则会沿用上一个聊天的战斗状态。
    try {
        const sc2 = storage.chatScope(getCtx());
        hydrateBattle(sc2).then(() => { try { renderTail(); } catch (_) { /* noop */ } }).catch(() => { /* noop */ });
    } catch (_) { /* noop */ }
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
 * finishBattle() 只把战报放进注入队列，而队列的落点是「最后一条玩家消息」——
 * 所以原先打完不说话，战报就一直躺着。这里补上缺的那一环：由插件自己发一条
 * 最短的用户消息，战报贴在它后面一起发出去，正文 AI 随即接写。
 *
 * 发不出去也不吞战报：所有「不发」的理由都带一句可读说明回给 UI。
 * UI 与调试接口共用本函数，避免两条路走出两种行为。
 */
function finishWithReport(opts) {
    const r = finishBattle(opts);
    if (!r || !r.ok) return r;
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

/** 战斗页要按这个开关决定收战提示怎么写。 */
function combatAutoEnabled() {
    return settings.combatAutoReport !== false;
}

/**
 * 玩家没点交战牌就直接发言 → 视为尝试脱离，做一次逃跑检定。
 *
 * 规则与卡内「逃跑」动作牌一致（d20 + 敏捷 > 12 + 目标敏捷），本地算。
 * 每场待战只判一次：判完打标记，避免玩家每说一句都被播一次逃跑。
 */
function maybeAutoFlee() {
    if (settings.modules && settings.modules.COMBAT_SYSTEM === false) return { ok: false, reason: 'off' };
    const p = pendingEncounter();
    if (!p || !Array.isArray(p.enemies) || !p.enemies.length) return { ok: false, reason: 'no-signal' };
    if (isBattling()) return { ok: false, reason: 'in-battle' };
    if (p.fleeTried) return { ok: false, reason: 'tried' };

    p.fleeTried = true;
    try { persistPending(p); } catch (_) { /* noop */ }
    const r = attemptFlee();
    if (r && r.ok) {
        try { toast(r.escape ? '未进入战斗，已尝试脱离：成功' : '未进入战斗，已尝试脱离：失败', r.escape ? 'ok' : 'warn'); } catch (_) { /* noop */ }
        try { renderTail(); } catch (_) { /* noop */ }
    }
    return r;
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
    battleBoard: () => getBoard(),
    /** 正文 AI 发来新的战斗信号：顶掉上一张战果牌，并把待战落盘（刷新后能回来）。 */
    onBattlePending: (sig) => {
        try {
            if (isBattling()) return;      // 打到一半时不顶掉当前局面
            setBoard(null);
            persistPending(sig);
        } catch (_) { /* noop */ }
    },
    showBattleReport: () => {
        const b = getBoard();
        if (!b || !b.report) { toast('还没有战报可看', 'warn'); return; }
        try { showText('战报 · ' + (b.outcome || '战斗结束'), b.report, { copyable: true }); }
        catch (_) { toast('战报：' + String(b.report).slice(0, 80), 'warn'); }
    },
    // 战斗记录（只读回顾，战斗 tab 顶部）
    battleRecords: () => listBattleRecords(),
    // 世界规则包（设置页要展示与手动重解析）
    worldpack: {
        diag: () => getPackDiag(),
        get: () => getWorldPack(),
        builtin: () => defaultPack(),
        parse: () => extractWorldPack({ getCtx, settings }),
        clear: () => clearWorldPack(),
        maybe: () => maybeExtractWorldPack('settings'),
        // 这张卡是否还没解析过世界规则（激活战斗 / 物品模块时用它决定要不要询问）
        needsInit: () => isBuiltinPack(),
        // 玩家在弹窗里点了「同意」：强制解析一次，不受自动闸门与重试上限约束
        consent: () => maybeExtractWorldPack('consent', { force: true }),
        lastReason: () => wpLast,
    },
    // 物品词表 / 生成协议（设置页展示与手动生成）
    lexicon: {
        get: () => getLexicon(),
        ready: () => isLexiconReady(),
        build: () => extractLexicon({ getCtx, settings, onReady: () => keepItemBridge(settings, { preferPrompt: settings.bridgeMode !== 'worldbook' }) }),
        clear: () => clearLexicon(),
        diag: () => ({
            ready: isLexiconReady(),
            effects: (getLexicon() && Array.isArray(getLexicon().effects)) ? getLexicon().effects.length : 0,
            protocolLen: (getLexicon() && getLexicon().protocol) ? String(getLexicon().protocol).length : 0,
            bridge: getItemBridgeInfo(),
        }),
    },
    renderTail,
    refreshMinimap,
    refreshWorkbench,
    openWorkbench,
    onChatChanged,
    leave: leaveFacilityNow,
    // 交战牌点下去就是这里：开战 + 切到战斗页（准备阶段）
    openBattle: () => {
        const r = startPendingBattle();
        if (!r.ok) {
            const M = {
                'no-signal': '没有待战信号（可能已经开过战了）',
                'no-hero': '还没读到角色数据（MVU 未就绪），无法进入战斗',
                'no-enemies': '敌人数据为空，无法进入战斗',
                'in-battle': '已经有一场战斗在进行中，先打完或放弃再来',
            };
            toast(M[r.reason] || ('无法进入战斗：' + (r.reason || '未知原因')), 'err');
            return r;
        }
        try { openPanel(); switchTab('combat'); } catch (_) { /* noop */ }
        try { renderTail(); } catch (_) { /* noop */ }
        toast('进入战斗准备：' + (r.state?.enemies?.length || 0) + ' 名敌人', 'ok');
        return r;
    },
    // 角色页（v1.8）：只读快照 + 写操作，与 API 完全同一条路
    items: {
        mounted: () => itemMounted,
        snapshot: getItemSnapshot,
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
    // 战斗页（v2.1）：配牌三击一轮，全部走 combat_link
    combat: {
        mounted: () => combatMounted,
        state: () => getBattleState(),
        start: (opts) => startBattle(opts),
        act: (orders) => actBattle(orders),
        finish: (opts) => finishWithReport(opts),
        autoEnabled: () => combatAutoEnabled(),
        abort: () => abortBattle(),
        hero: () => heroFighter(),
        suggest: (spec) => suggestEnemy(spec),
        // v2.17 单位来源：卡内队友（MVU 读）与临时友方（AI 生成，需夹紧）
        party: () => partyFighters(),
        ally: (spec) => suggestAlly(spec),
        heroInState: () => heroIn(getBattleState()),
        preview: () => battleReport(),
        room: () => currentRoomInfo(),
        // 配牌：WOA.combat.cards() 看卡池 → deck([[攻,动]×3]) → plan() → step()/runRound()
        cards: () => heroCards(),
        cardsOf: (id) => cardsOfUnit(id),
        // deck() 不带参数 = 看当前配牌；带参数 = 覆盖配牌（等同 plan）
        deck: (d) => (d ? planBattle(d) : ((getBattleState() || {}).plans || null)),
        check: (d) => previewDeck(d),
        plan: (d) => planBattle(d),
        step: () => stepBattle(),
        runRound: () => runRoundBattle(),
        tactic: (t) => setTactic(t),
        auto: () => autoDeck(),
        // P1-4：正文 AI 给的待战信号（战斗桥接协议里的 BATTLE_SIGNAL）
        signal: () => pendingEncounter(),
        clearSignal: () => dropPendingEncounter(),
        startFromSignal: (o) => startPendingBattle(o),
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
function teardown() {
    try { teardownPipeline(); } catch (e) { console.warn('[WOA] 停用清理失败', e); }
    try { teardownShell(); } catch (e) { console.warn('[WOA] UI 清理失败', e); }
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
let hostRef = null;        // 宿主引用（切聊天时补挂物品要用）
let combatStore = null;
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

/* -------------------------------------------------- 世界规则包：自动解析 */

let wpTries = 0;       // 本会话已尝试次数（失败重试也有上限，别一直烧 API）
let wpBusy = false;
// 最近一次「该抽没抽」的原因，给设置页显示用 —— 否则只能猜闸门卡在哪一条
let wpLast = { reason: '', at: 0, errors: [] };
function noteWp(reason, errors) {
    wpLast = { reason, at: Date.now(), errors: errors || [] };
    return { ok: false, reason, errors: errors || [] };
}

/** 配了 API 才自动抽；没配就静默等玩家去设置页配，不弹错。 */
function apiReady() {
    const has = (o) => !!(o && (o.baseUrl || o.apiKey));
    if (has(settings)) return true;
    try { return Array.isArray(settings.apiPresets) && settings.apiPresets.some(has); } catch (_) { return false; }
}

/**
 * 为本卡抽一次世界规则包（一张卡一份数值刻度）。
 *
 * 时机是这里唯一的难点：插件在页面加载时就 boot，而角色卡与世界书要等进入会话才有。
 * 启动那次大概率拿不到卡，所以真正的第一次通常由 onChatChanged 触发。
 *
 * 刻意不做的事：
 *   - 不 await 进启动关键路径（一次 API 几百毫秒到几秒，会拖住整个 UI）
 *   - 失败不无限重试（本会话最多 2 次，剩下交给设置页的「重新解析」）
 *   - 模块全关时不抽（那两张表没人读，纯烧 token）
 */
async function maybeExtractWorldPack(reason, opts = {}) {
    const force = !!opts.force;      // 玩家在弹窗里明确同意 → 不受「自动」闸门与重试上限约束
    if (wpBusy) return noteWp('busy');
    if (!force && settings.worldpackAuto === false) return noteWp('off');
    if (!force && !settings.initialized) return noteWp('not-initialized');
    if (!isBuiltinPack()) return noteWp('has-pack');
    if (!force && wpTries >= 2) return noteWp('tried');
    if (!apiReady()) return noteWp('no-api');

    const mods = activeModules(settings);
    if (mods.indexOf('COMBAT_SYSTEM') < 0 && mods.indexOf('ITEM_CRAFT') < 0) {
        return noteWp('no-module');
    }

    const ctx0 = getCtx() || {};
    const chid = ctx0.characterId ?? ctx0.this_chid ?? ctx0.chid;
    if (chid === undefined || chid === null || chid === '') return noteWp('no-char');

    wpBusy = true;
    wpTries += 1;
    try {
        console.info('[WOA] 开始为本卡解析世界规则包（第 ' + wpTries + ' 次 · ' + reason + '）');
        const r = await extractWorldPack({ getCtx, settings });
        if (r.ok) {
            const p = r.pack || {};
            console.info('[WOA] 世界规则包已就绪：属性 ' + (p.attrs || []).join('/')
                + ' · 品质 ' + (p.qualities || []).join('/'));
            try { toast('世界规则已解析：' + ((p.attrs || []).join(' / ') || '默认属性'), 'ok'); } catch (_) { /* noop */ }
            try { refreshItemViews(); } catch (_) { /* noop */ }
            return { ok: true, pack: p };
        }
        console.warn('[WOA] 世界规则解析失败：' + ((r.errors || []).join('；') || '未给原因'));
        return noteWp('failed', r.errors || []);
    } catch (e) {
        console.warn('[WOA] 世界规则解析异常', e);
        return noteWp('exception', [String(e && e.message || e)]);
    } finally {
        wpBusy = false;
    }
}

/** 读回本聊天的战牌与待战（不依赖 MVU：没 MVU 时战牌也要在）。 */
async function hydrateBattle(scope) {
    try {
        combatBoard = (await storage.read(scope, 'battle_board')) || null;
        hydrateBoard(combatBoard);
    } catch (_) { /* noop */ }
    try {
        restorePending(await storage.read(scope, 'battle_pending'));
    } catch (_) { /* noop */ }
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
            getPack: () => getWorldPack(),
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
                getPack: () => getWorldPack(),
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
            try { combatStore = await storage.read(scope, 'combat') || null; } catch (_) { combatStore = null; }
            // 战牌状态与待战遭遇都要落盘：刷新页面后按钮要能回来
            try { combatBoard = await storage.read(scope, 'battle_board') || null; } catch (_) { combatBoard = null; }
            try { restorePending(await storage.read(scope, 'battle_pending')); } catch (_) { /* noop */ }
            const b = installCombatLink({
                load: () => combatStore,
                save: (v) => {
                    combatStore = v;
                    try { storage.write(scope, 'combat', v); } catch (_) { /* noop */ }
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
                getPack: () => getWorldPack(),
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
 */
function commitCombatPools(allies) {
    const list = allies || [];
    // 认 id 而不是「第一个 ally」：有队友之后，顺序不再是隐式约定
    const hero = list.find(a => a && a.id === 'hero')
        || list.find(a => a && a.side === 'ally');
    if (!hero) return false;
    const Mvu = getMvu();
    if (!Mvu || typeof Mvu.getCurrentMvuData !== 'function') return false;
    try {
        const data = Mvu.getCurrentMvuData();
        const sd = data && data.stat_data;
        if (!sd) return false;
        // 角色层用结构发现：换一张把角色叫「角色数据 / 玩家信息」的卡也能写回去
        const hk = heroKeyOf(sd);
        const who = (hk && sd[hk]) || sd['主角'] || sd['角色'];
        if (!who) return false;
        if (who['生命值'] && hero.hp) who['生命值']['当前'] = hero.hp.cur;
        if (who['法力值'] && hero.mp) who['法力值']['当前'] = hero.mp.cur;
        if (who['体力值'] && hero.sp) who['体力值']['当前'] = hero.sp.cur;
        if (typeof Mvu.replaceCurrentMvuData === 'function') Mvu.replaceCurrentMvuData(sd);
        return true;
    } catch (e) { return false; }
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
            try { combatStore = (await storage.read(sc, 'combat')) || null; } catch (_) { combatStore = null; }
            installCombatLink({
                load: () => combatStore,
                save: (v) => { combatStore = v; try { storage.write(sc, 'combat', v); } catch (_) { /* noop */ } },
                boardLoad: () => combatBoard,
                boardSave: (v) => {
                    combatBoard = v;
                    try { storage.write(sc, 'battle_board', v); } catch (_) { /* noop */ }
                    try { renderTail(); } catch (_) { /* noop */ }
                },
                pendingSave: (v) => { try { storage.write(sc, 'battle_pending', v); } catch (_) { /* noop */ } },
                getPack: () => getWorldPack(),
            });
        } catch (e) { console.warn('[WOA] 战斗接线未完成', e); }

        // 视觉层剥离 MAP_SIGNAL 注释（聊天文件里保留，按用户确认的零污染边界）
        await installSignalCommentHook();
        // 视觉层隐藏注入块（借用宿主正则扩展的 markdownOnly 规则：只改显示，不改发送）
        try { ensureHideRule(settings.hideInjection !== false); } catch (e) { console.warn('[WOA] 隐藏规则安装失败', e); }

        configurePipeline(deps);
        installPipeline(host.bus, host.eventTypes ?? EVENT_TYPES);

        // 未点交战牌就发言 = 视为脱离。
        // 必须注册在注入通道【之前】：注入器在 MESSAGE_SENT 里立即 flush，
        // 晚注册就只能排到下一轮，逃跑结果贴不到这句话上。
        try {
            const ET = host.eventTypes ?? EVENT_TYPES;
            if (host.bus && typeof host.bus.on === 'function') {
                host.bus.on(ET.MESSAGE_SENT || 'message_sent', () => {
                    try { maybeAutoFlee(); } catch (e) { /* noop */ }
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

        // 世界规则包（v2.2）：先读回本卡上一轮抽好的那份。
        // 读不到就用内置的命定之诗刻度 —— 这一步绝不能失败，失败整个插件就废了。
        try {
            const ok = installWorldPack({
                getScope: () => storage.chatScope(getCtx()),
                read: (sc, k) => storage.read(sc, k),
                write: (sc, k, v) => storage.write(sc, k, v),
            }).ok;
            // 物品词表与生成协议：与规则包同一套存储依赖，读回上一轮的编译结果
            try {
                installLexiconStore({
                    getScope: () => storage.chatScope(getCtx()),
                    read: (sc, k) => storage.read(sc, k),
                    write: (sc, k, v) => storage.write(sc, k, v),
                });
                await loadLexicon();
            } catch (e) { console.warn('[WOA] 词表载入失败', e); }
            // 战斗记录（插件页的历史，最多 20 条）
            try {
                installBattleLog({
                    getScope: () => storage.chatScope(getCtx()),
                    read: (sc, k) => storage.read(sc, k),
                    write: (sc, k, v) => storage.write(sc, k, v),
                });
                await loadBattleRecords();
            } catch (e) { console.warn('[WOA] 战斗记录载入失败', e); }
            const wp = await ensureWorldPack();
            console.info('[WOA] 世界规则包：'
                + (wp.from === 'default'
                    ? '内置刻度（尚未为本卡解析）' + (ok ? '' : ' · 存储依赖未就绪')
                    : '已载入（来源 ' + wp.from + '）'));
            // 不在启动时自动解析：见 onChatChanged 的说明。
        } catch (e) { console.warn('[WOA] 世界规则包载入失败', e); }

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

        // 已完成初始化的玩家：启动即常驻一次桥接协议（世界书模式下会先校验条目仍在）
        if (settings.enabled && settings.initialized) {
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
            // 世界规则包（v2.2）：一张卡一份刻度，战斗 / 物品 / 生产共用
            //   WOA.worldpack.diag()        看当前是内置还是已为本卡解析
            //   WOA.worldpack.validate(j)   只校验不落盘
            //   WOA.worldpack.set(j)        手动灌一份（走同一套校验）
            //   WOA.worldpack.clear()       回到内置刻度
            worldpack: {
                get: () => getWorldPack(),
                diag: () => getPackDiag(),
                validate: (json) => validatePack(json),
                set: (json) => setWorldPack(json, 'manual'),
                clear: () => clearWorldPack(),
                attrs: (raw) => mapAttrs(getWorldPack(), raw),
                builtin: () => defaultPack(),
                // WOA.worldpack.extract() 手动重抽一次（会花一次插件 AI 调用）
                extract: () => extractWorldPack({ getCtx, settings }),
                // WOA.worldpack.auto() 看自动解析是否开着；.auto(false) 关掉
                auto: (v) => {
                    if (v === undefined) return settings.worldpackAuto !== false;
                    settings = { ...settings, worldpackAuto: !!v };
                    saveSettings(settings);
                    return settings.worldpackAuto;
                },
                // WOA.worldpack.maybe() 手动触发一次「该抽就抽」（走同一套闸门，不强制）
                maybe: () => maybeExtractWorldPack('manual'),
                tries: () => wpTries,
            },
            // 战斗记录（只读）
            //   WOA.battles.list()  看全部记录
            //   WOA.battles.clear() 清空
            battles: {
                list: () => listBattleRecords(),
                clear: () => clearBattleRecords(),
                max: () => 20,
            },
            // 物品词表 / 生成协议（v2.9）
            //   WOA.lexicon.get()      看当前词表
            //   WOA.lexicon.build()    编译一次（花一次插件 AI 调用）并注入协议条目
            //   WOA.lexicon.clear()    清掉词表与协议条目
            //   WOA.lexicon.reverse()  看反查表（术语→id），排查「写了却不结算」用
            lexicon: {
                get: () => getLexicon(),
                ready: () => isLexiconReady(),
                parse: (item) => parseItemProtocol(item || {}, getLexicon()),
                diag: () => ({
                    ready: isLexiconReady(),
                    effects: (() => { const l = getLexicon(); return l && Array.isArray(l.effects) ? l.effects.length : 0; })(),
                    protocolLen: (() => { const l = getLexicon(); return l && l.protocol ? String(l.protocol).length : 0; })(),
                    bridge: getItemBridgeInfo(),
                }),
                build: () => extractLexicon({
                    getCtx,
                    settings,
                    onReady: () => keepItemBridge(settings, { preferPrompt: settings.bridgeMode !== 'worldbook' }),
                }),
                clear: async () => {
                    const r = await clearLexicon();
                    try { await removeItemBridge(); } catch (_) { /* noop */ }
                    return r;
                },
                reverse: () => {
                    const rev = buildReverseMap(getLexicon());
                    return { map: rev.map, dup: rev.dup, count: Object.keys(rev.map).length };
                },
                entryName: () => ITEM_BRIDGE_NAME,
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
            // 战斗（v2.1）：配牌三击一轮，数值本地算，战报进注入队列
            //   WOA.combat.start({enemies:[{name:'霜狼',level:6}]})
            //   → WOA.combat.cards() 看卡池 → auto() / deck([[攻,动]×3]) → step() / runRound() → finish()
            combat: {
                mounted: () => combatMounted,
                start: (o) => startBattle(o),
                act: (o) => actBattle(o || []),
                finish: (o) => finishWithReport(o),
                abort: () => abortBattle(),
                // 战报自动回灌：autoReport() 回答「现在会不会发、卡在哪条闸门」
                autoReport: () => combatAutoDiag(),
                autoEnabled: () => combatAutoEnabled(),
                // 战牌状态：board() 读；board(rec) 写（'result' 可直接预览战果牌）
                board: (v) => (v === undefined ? getBoard() : setBoard(v)),
                // 手动试一次逃跑检定（不改待战，除非成功）
                flee: () => maybeAutoFlee(),
                state: () => getBattleState(),
                report: () => battleReport(),
                preview: () => battleReport(),
        suggest: (spec) => suggestEnemy(spec),
        // v2.17 单位来源：卡内队友（读 MVU 队伍）与临时友方（AI 生成，需夹紧）
        party: () => partyFighters(),
        ally: (spec) => suggestAlly(spec),
        heroInState: () => heroIn(getBattleState()),
        diag: () => getCombatDiag(),
                // 配牌层（v2.1）
                cards: () => heroCards(),
                cardsOf: (id) => cardsOfUnit(id),
                // deck() 不带参数 = 看当前配牌；带参数 = 覆盖配牌（等同 plan）
                deck: (d) => (d ? planBattle(d) : ((getBattleState() || {}).plans || null)),
                check: (d) => previewDeck(d),
                plan: (d) => planBattle(d),
                auto: () => autoDeck(),
                tactic: (t) => setTactic(t),
                step: () => stepBattle(),
                runRound: () => runRoundBattle(),
                // P1-4：正文 AI 的待战信号（BATTLE_SIGNAL）
                signal: () => pendingEncounter(),
                clearSignal: () => dropPendingEncounter(),
                startFromSignal: (o) => startPendingBattle(o),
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
