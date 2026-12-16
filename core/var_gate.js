/**
 * core/var_gate.js — 「等 MVU 变量更新完」的门闸（v2.23）
 * ============================================================================
 * 为什么需要它（2026-12-16 用户定序）：
 *   快速模式下，插件的两个任务必须排在「变量更新完毕」之后：
 *     正文叙事 → 变量更新 → 地图与空间探索任务（没有信号则跳过）→ 世界助手基础任务
 *   而宿主 1.19 的真实时序是（public/script.js 流式路径）：
 *     chat[id].mes 写完 → GENERATION_ENDED（不 await）→ MESSAGE_RECEIVED → CHARACTER_MESSAGE_RENDERED
 *   MVU（卡内 MagVarUpdate bundle）把变量写入挂在 MESSAGE_RECEIVED 上，且监听器是
 *   「按注册顺序逐个 await」的——插件在扩展 boot 时就注册了，MVU 是进会话后才注册，
 *   所以插件的监听器排在 MVU 前面。插件一旦在自己的监听器里 await 插件 AI，
 *   就会把 MVU 的变量写入和楼层渲染一起堵在后面。
 *
 * 本模块只做一件事：**不阻塞宿主**地判断「这一轮的变量是不是已经写完了」。
 *
 * 判定依据（全部来自 MVU bundle 源码核对，不是猜的）：
 *   1. 事件：MVU 在解析 <UpdateVariable> 前后各发一次
 *      mag_variable_update_started / mag_variable_update_ended（走 eventSource.emit，
 *      酒馆助手 function/event.ts 的 eventEmit 就是 eventSource.emit）。
 *   2. 落点：cn() 在 ended 之后才 updateVariablesWith({type:'message'})，
 *      写进 chat[id].variables[swipe_id].stat_data，再 setChatMessages(refresh:'affected')。
 *   3. 额外模型解析：MVU 的「额外模型解析」会在正文之后再发一次模型请求来生成
 *      <UpdateVariable>，期间 runtimes.is_during_extra_analysis = true，并被 watcher
 *      同步写进全局变量 extra_analysis。这段时间变量还没定稿，必须继续等。
 *
 * 兜底：等不到就超时放行（宁可晚一点、绝不卡死），并把原因写进诊断。
 */
import { getRawMessage, hasMvuVariables } from './st_adapter.js';

const EV_STARTED = 'mag_variable_update_started';
const EV_ENDED = 'mag_variable_update_ended';
const EV_SINGLE = 'mag_variable_updated';

let offs = [];
let inFlight = 0;        // 已 started 未 ended 的更新轮数
let startedCount = 0;
let endedCount = 0;
let lastEventAt = 0;
let lastResult = null;

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

/** 订阅 MVU 的变量更新事件（幂等；总线不可用时静默降级为「只靠落点轮询」）。 */
export function installVarGate(bus) {
    teardownVarGate();
    if (!bus || typeof bus.on !== 'function') return false;
    const on = (name, fn) => {
        try {
            const off = bus.on(name, fn);
            offs.push(typeof off === 'function' ? off : () => bus.off?.(name, fn));
        } catch (e) {
            console.warn('[WOA][varGate] 订阅失败：' + name, e);
        }
    };
    on(EV_STARTED, () => { startedCount++; inFlight++; lastEventAt = Date.now(); });
    on(EV_ENDED, () => { endedCount++; inFlight = Math.max(0, inFlight - 1); lastEventAt = Date.now(); });
    on(EV_SINGLE, () => { lastEventAt = Date.now(); });
    return true;
}

export function teardownVarGate() {
    for (const off of offs.splice(0)) {
        try { off(); } catch (_) { /* host already detached */ }
    }
    inFlight = 0;
}

/** 找一个带 isDuringExtraAnalysis 的 Mvu 对象（顶层 / 父窗口 / 消息 iframe）。 */
function findMvuApi() {
    const pick = (w, label) => {
        try {
            const m = w?.Mvu;
            if (m && typeof m === 'object' && typeof m.isDuringExtraAnalysis === 'function') return m;
            const th = w?.TavernHelper?.Mvu;
            if (th && typeof th.isDuringExtraAnalysis === 'function') return th;
        } catch (_) { /* 跨域 */ }
        return null;
    };
    let hit = pick(globalThis, 'window');
    if (hit) return hit;
    try { hit = pick(globalThis.parent, 'parent'); } catch (_) { hit = null; }
    if (hit) return hit;
    try {
        const frames = Array.prototype.slice.call(document.querySelectorAll('iframe'));
        for (const f of frames) {
            try { hit = pick(f.contentWindow, 'iframe'); } catch (_) { hit = null; }
            if (hit) return hit;
        }
    } catch (_) { /* noop */ }
    return null;
}

/** MVU 是否正在做「额外模型解析」（此时变量还没定稿）。 */
function isExtraAnalysis() {
    try {
        const th = globalThis.TavernHelper;
        if (th && typeof th.getVariables === 'function') {
            const g = th.getVariables({ type: 'global' });
            if (g && g.extra_analysis === true) return true;
        }
    } catch (_) { /* noop */ }
    try {
        const mvu = findMvuApi();
        if (mvu && typeof mvu.isDuringExtraAnalysis === 'function') return !!mvu.isDuringExtraAnalysis();
    } catch (_) { /* noop */ }
    return false;
}

/** 这一轮正文里有没有 MVU 的指令块——有就说明「一定会有一次更新」，值得多等一会儿。 */
function expectsUpdate(messageId) {
    if (!Number.isInteger(messageId)) return false;
    const raw = getRawMessage(messageId);
    if (!raw?.mes) return false;
    return /<UpdateVariable/i.test(raw.mes) || /<initvar/i.test(raw.mes);
}

/** 变量是否已经落到这一层楼上（MVU 的写入落点）。 */
function landed(messageId) {
    if (!Number.isInteger(messageId)) return true;      // 不知道是哪一层：不拿它卡人
    const raw = getRawMessage(messageId);
    return !!(raw?.variables && raw.variables.stat_data);
}

/**
 * 等这一轮的变量更新结束。
 * @param {object} opts
 * @param {number} [opts.messageId]  本轮正文楼层下标
 * @param {number} [opts.timeoutMs]   总上限（默认 45 秒；超时放行）
 * @param {number} [opts.quietMs]     最后一次变量事件之后要安静多久（默认 400ms）
 * @param {number} [opts.graceMs]     没等到任何事件时，等多久就认定「这轮没有更新」（默认 6 秒）
 * @returns {Promise<{ok:boolean, reason:string, waitedMs:number, rounds:number}>}
 */
export async function waitForVariablesSettled(opts = {}) {
    const timeoutMs = Math.max(1000, Math.min(600000, Number(opts.timeoutMs ?? 45000)));
    const quietMs = Math.max(50, Number(opts.quietMs ?? 400));
    const graceMs = Math.max(200, Number(opts.graceMs ?? 6000));
    const pollMs = 80;
    const t0 = Date.now();
    const startEnded = endedCount;
    const messageId = Number.isInteger(opts.messageId) ? opts.messageId : null;
    const mvuPresent = hasMvuVariables();
    const everActive = startedCount > 0;
    const mustUpdate = expectsUpdate(messageId);

    const done = (reason, ok = true) => {
        lastResult = {
            ok, reason,
            waitedMs: Date.now() - t0,
            rounds: endedCount - startEnded,
            mvuPresent, mustUpdate,
            at: Date.now(),
        };
        return lastResult;
    };

    // 完全没有 MVU（没卡脚本 / 聊天里没有任何变量）：没必要干等。
    if (!mvuPresent && !everActive) {
        await sleep(120);
        return done('no-mvu');
    }

    for (;;) {
        const now = Date.now();
        const elapsed = now - t0;
        const quiet = now - lastEventAt >= quietMs;
        const sawRound = endedCount > startEnded;

        if (inFlight === 0 && !isExtraAnalysis() && quiet) {
            // 变量已经落到这一层楼上（MVU 只在解析完之后才写 chat[id].variables[swipe]）
            if (landed(messageId) && (sawRound || !mustUpdate || elapsed >= graceMs)) {
                return done('updated');
            }
            // 事件已结束但变量迟迟不落盘：最多再等 2 秒，别把插件任务一起拖死
            if (sawRound && now - lastEventAt > 2000) return done('updated');
            // MVU 在，但这轮它没有任何更新（回复太短 / 没有 stat_data / 被节流）
            if (!mustUpdate && elapsed >= graceMs) return done('idle');
        }
        // 更新卡死保护：started 之后 20 秒没有 ended，别把插件任务一起拖死
        if (inFlight > 0 && now - lastEventAt > 20000) return done('stalled');
        if (elapsed >= timeoutMs) return done('timeout', false);

        await sleep(pollMs);
    }
}

export function getVarGateDiag() {
    return {
        inFlight, startedCount, endedCount, lastEventAt,
        last: lastResult ? { ...lastResult } : null,
    };
}

export default {
    installVarGate,
    teardownVarGate,
    waitForVariablesSettled,
    getVarGateDiag,
};
