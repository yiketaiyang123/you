/**
 * 轮次链的顺序不变量（v2.23.2）
 *   node tools/test_turn_chain.mjs
 *
 * 用户 2026-12-18 报：「地图生成没完成之前基础任务就开始跑了」。
 * 根因：宿主流式路径先发 GENERATION_ENDED（script.js:3536，不 await）再发 MESSAGE_RECEIVED
 * （script.js:3799），而插件两个事件都注册了轮次链 → 同一轮起两条链，各自建图、各自排基础任务；
 * 先入队的基础任务只等自己那条建图任务，于是「第二张图还在生成，基础任务已经开工」。
 *
 * 这里用假宿主 + 假 fetch 真跑一遍，钉住三条不变量：
 *   1. 同一楼层只建一次图（地图 API 只调一次）
 *   2. 基础任务必须在地图任务**结束之后**才开始
 *   3. 没有 MAP_SIGNAL 时不建图，基础任务照常跑
 */
import assert from 'node:assert/strict';

// ---------------------------------------------------------------------------
// 假宿主
// ---------------------------------------------------------------------------
const ctx = { chat: [], chatId: 'chat-turn-chain', eventSource: null, event_types: {} };
globalThis.SillyTavern = { getContext: () => ctx };

const store = new Map();
globalThis.localStorage = {
    get length() { return store.size; },
    key: i => Array.from(store.keys())[i] ?? null,
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: k => { store.delete(k); },
};

// ---------------------------------------------------------------------------
// 假 fetch：按系统提示词区分「地图任务 / 基础任务」，并记录起止时间
// ---------------------------------------------------------------------------
const calls = [];
let inFlight = 0;
let mapDelayMs = 120;
let dailyDelayMs = 60;

const MAP_JSON = {
    location_key: '王都-旧城区-灰烬修道院',
    facility_name: '灰烬修道院',
    danger_rating: 'Lv1-5',
    worldbook_constraints: { worldview_type: '低魔' },
    nodes: [
        { node_id: 'node_1', name: '正门', depth_tier: 'outer', grid_pos: { row: 1, col: 1 }, connected_to: ['node_2'], is_exit_node: true, visited: true, env_description: '入口' },
        { node_id: 'node_2', name: '回廊', depth_tier: 'middle', grid_pos: { row: 1, col: 2 }, connected_to: ['node_1', 'node_3'] },
        { node_id: 'node_3', name: '主厅', depth_tier: 'core', grid_pos: { row: 1, col: 3 }, connected_to: ['node_2'] },
    ],
};
const DAILY_JSON = {
    modules_output: {
        map_explore: {
            scene_mode: 'CLOSED',
            full_coordinate: '王都-旧城区-灰烬修道院',
            current_node_id: 'node_1',
            scene_lifecycle: { transition: 'NONE', persist_closed_map: false },
            notice: 'NONE',
        },
    },
    director_guide: '继续探索修道院。',
};

globalThis.fetch = async (url, options = {}) => {
    const body = String(options.body ?? '');
    const isChat = body.includes('"messages"');
    if (!isChat) {
        // 世界书读写等旁路请求：一律给空世界书
        return { ok: true, status: 200, text: async () => JSON.stringify({ entries: {} }) };
    }
    const kind = body.includes('Plugin_Closed_Map_Generator_Tool') ? 'map' : 'daily';
    const rec = { kind, url: String(url), start: Date.now(), end: 0 };
    calls.push(rec);
    inFlight++;
    try {
        await new Promise(r => setTimeout(r, kind === 'map' ? mapDelayMs : dailyDelayMs));
    } finally {
        inFlight--;
    }
    rec.end = Date.now();
    const payload = { choices: [{ message: { content: JSON.stringify(kind === 'map' ? MAP_JSON : DAILY_JSON) } }] };
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
};

const { detectHost } = await import('../core/st_adapter.js');
const pipeline = await import('../core/pipeline_interceptor.js');
await detectHost();

const ET = {
    MESSAGE_RECEIVED: 'message_received',
    CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
    USER_MESSAGE_RENDERED: 'user_message_rendered',
    MESSAGE_UPDATED: 'message_updated',
    MESSAGE_DELETED: 'message_deleted',
    MESSAGE_EDITED: 'message_edited',
    MESSAGE_SWIPED: 'message_swiped',
    MESSAGE_SWIPE_DELETED: 'message_swipe_deleted',
    MORE_MESSAGES_LOADED: 'more_messages_loaded',
    GENERATION_ENDED: 'generation_ended',
    GENERATION_AFTER_COMMANDS: 'generation_after_commands',
    CHAT_COMPLETION_PROMPT_READY: 'chat_completion_prompt_ready',
    GENERATE_AFTER_COMBINE_PROMPTS: 'generate_after_combine_prompts',
    CHAT_CHANGED: 'chat_changed',
};

function makeBus() {
    const map = new Map();
    return {
        on(name, fn) {
            if (!map.has(name)) map.set(name, new Set());
            map.get(name).add(fn);
            return () => map.get(name)?.delete(fn);
        },
        off(name, fn) { map.get(name)?.delete(fn); },
        emit(name, ...args) {
            for (const fn of Array.from(map.get(name) ?? [])) fn(...args);
        },
    };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
let runNo = 0;
const REPLY_TPL = loc => '你推开修道院的铁门，尘土扬起。\n\n<!-- MAP_SIGNAL: ' + loc + ' -->';

/** 造一段聊天：历史楼层带 MVU 变量（说明这张卡有 MVU），本轮正文是全新楼层。 */
function seed({ signal = true, location = '' } = {}) {
    ctx.chat = [
        { is_user: true, mes: '我往北走' },
        { is_user: false, mes: '上一轮正文', swipe_id: 0, variables: [{ stat_data: { 主角: { 生命值: { 当前: 100 } } } }] },
        { is_user: true, mes: '我推开铁门' },
        { is_user: false, mes: signal ? REPLY_TPL(location) : '你推开铁门，尘土扬起。', swipe_id: 0 },
    ];
    return 3;
}

function makeDeps() {
    let state = {
        scene_mode: 'OPEN', full_coordinate: '王都-旧城区',
        current_map_key: null, facility_index: [], last_generation_key: null,
    };
    return {
        getSettings: async () => ({
            enabled: true,
            narrativeMode: 'fast',
            modules: { MAP_EXPLORE: true },
            baseUrl: 'https://example.invalid/v1',
            apiKey: 'k',
            model: 'test-model',
            channel: 'direct',
            timeoutMs: 5000,
            fastMode: { timeoutMs: 20000, stageDepth: 1, varGateTimeoutMs: 8000 },
        }),
        getState: async () => state,
        saveState: async s => { state = s; },
        getCtx: () => ctx,
        toast: () => {},
        renderTail: () => {},
        refreshMinimap: async () => {},
        invalidateStateCache: () => {},
        canQueueBattle: () => true,
        onBattlePending: () => {},
        onBattleResultMessage: () => {},
        onChatChanged: () => {},
    };
}

/** 等上一轮彻底安静：没有在飞的请求，且连续 300ms 没有新请求进来。 */
async function settle() {
    const t0 = Date.now();
    let lastCount = calls.length;
    let quietSince = Date.now();
    while (Date.now() - t0 < 8000) {
        await sleep(50);
        if (calls.length !== lastCount) { lastCount = calls.length; quietSince = Date.now(); }
        if (inFlight === 0 && Date.now() - quietSince > 300) return;
    }
}

async function runTurn({ signal = true, mvuRewrite = false } = {}) {
    await settle();
    pipeline.teardownPipeline();
    calls.length = 0;
    store.clear();               // 清掉上一轮存下的地图，否则本地精确检索命中 = 0 API，建图不会发请求
    const bus = makeBus();
    // 每轮换一个场所名：即使存档没清干净，本地精确检索也绝不会命中，建图必然发一次请求
    const location = '王都-旧城区-灰烬修道院' + (++runNo);
    const id = seed({ signal, location });
    pipeline.configurePipeline(makeDeps());
    pipeline.installPipeline(bus, ET);

    if (!mvuRewrite) {
        // 宿主流式路径的真实顺序：GENERATION_ENDED（不 await）→ MESSAGE_RECEIVED
        bus.emit(ET.GENERATION_ENDED, ctx.chat.length);
        bus.emit(ET.MESSAGE_RECEIVED, id, 'normal');
        await sleep(30);
        bus.emit('mag_variable_update_started', {});
        ctx.chat[id].variables = [{ stat_data: { 主角: { 生命值: { 当前: 90 } } } }];
        bus.emit('mag_variable_update_ended', {}, {});
    } else {
        // 复现旧 bug 的确定性时序：
        //   ① GENERATION_ENDED 先起第一条链 → ② MVU 更新 → ③ 第一条链放行并开始建图
        //   → ④ MVU 的 setChatMessages(refresh) **再改写一次 mes**（追加占位符）
        //   → ⑤ MESSAGE_RECEIVED 起第二条链，它读到的是改写后的 mes。
        // 旧代码用整段 mes 当去重键 + 不认领楼层 → 第二条链会再建一次图，
        // 而先入队的基础任务只等自己那条建图任务，第二张图没跑完它就开工。
        bus.emit(ET.GENERATION_ENDED, ctx.chat.length);
        await sleep(30);
        bus.emit('mag_variable_update_started', {});
        ctx.chat[id].variables = [{ stat_data: { 主角: { 生命值: { 当前: 90 } } } }];
        bus.emit('mag_variable_update_ended', {}, {});
        const t1 = Date.now();
        while (Date.now() - t1 < 8000 && !calls.some(c => c.kind === 'map')) await sleep(40);
        ctx.chat[id].mes += '\n<StatusPlaceHolderImpl/>';     // MVU 的界面刷新改写了正文
        bus.emit(ET.MESSAGE_RECEIVED, id, 'normal');
    }

    const t0 = Date.now();
    while (Date.now() - t0 < (mvuRewrite ? 14000 : 6000)) {
        if (calls.some(c => c.kind === 'daily' && c.end) && calls.every(c => c.end)) break;
        await sleep(40);
    }
    await sleep(400);     // 留出「万一还有第二条链」的窗口
    return { id, calls: calls.map(c => ({ ...c })) };
}

let pass = 0;
async function t(name, fn) {
    try { await fn(); pass++; console.log('  OK  ' + name); }
    catch (e) { console.log('  FAIL ' + name + '\n       ' + (e?.message ?? e)); process.exitCode = 1; }
}

await t('同一楼层只建一次图，且基础任务严格晚于地图任务', async () => {
    const { calls: c } = await runTurn();
    const maps = c.filter(x => x.kind === 'map');
    const dailies = c.filter(x => x.kind === 'daily');
    assert.equal(maps.length, 1, '地图任务只应调用一次，实际 ' + maps.length + ' 次');
    assert.equal(dailies.length, 1, '基础任务只应调用一次，实际 ' + dailies.length + ' 次');
    assert.ok(dailies[0].start >= maps[0].end,
        `基础任务不得早于地图任务结束（map end=${maps[0].end}, daily start=${dailies[0].start}）`);
});

await t('地图任务进行中时，基础任务不得已经开始', async () => {
    const { calls: c } = await runTurn();
    const maps = c.filter(x => x.kind === 'map');
    const dailies = c.filter(x => x.kind === 'daily');
    const dump = c.map(x => `${x.kind}[${x.start}..${x.end}]`).join(' ');
    assert.ok(maps.length >= 1, '应当有地图任务，实际：' + dump);
    const lastMapEnd = Math.max(...maps.map(x => x.end));
    const early = dailies.filter(x => x.start < lastMapEnd);
    assert.equal(early.length, 0, '有 ' + early.length + ' 次基础任务在地图任务结束前就启动了：' + dump);
});

await t('没有 MAP_SIGNAL：不建图，基础任务照常跑', async () => {
    const { calls: c } = await runTurn({ signal: false });
    assert.equal(c.filter(x => x.kind === 'map').length, 0, '不该有地图任务');
    assert.equal(c.filter(x => x.kind === 'daily').length, 1, '基础任务应跑一次');
});

await t('MVU 改写正文后再来第二个事件：仍只建一次图，基础任务仍晚于地图', async () => {
    const { calls: c } = await runTurn({ mvuRewrite: true });
    const maps = c.filter(x => x.kind === 'map');
    const dailies = c.filter(x => x.kind === 'daily');
    const dump = c.map(x => `${x.kind}[${x.start}..${x.end}]`).join(' ');
    assert.equal(maps.length, 1, '地图任务只应调用一次，实际 ' + maps.length + ' 次：' + dump);
    assert.equal(dailies.length, 1, '基础任务只应调用一次，实际 ' + dailies.length + ' 次：' + dump);
    assert.ok(dailies[0].start >= maps[0].end,
        `基础任务不得早于地图任务结束：${dump}`);
});

pipeline.teardownPipeline();
console.log(`\n轮次链顺序：${pass} 项通过` + (process.exitCode ? '，有失败' : ''));
