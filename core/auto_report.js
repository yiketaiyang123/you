/**
 * core/auto_report.js — 战报自动回灌（P2-7）
 * ============================================================================
 * 为什么需要它：
 *   finishBattleV7() 只是把战报塞进注入队列。队列的落点在「最后一条玩家消息」，
 *   所以原先打完不说话，战报就一直躺着 —— 玩家必须先随便打一句话，正文 AI
 *   才看得到结果。这不是设计，是漏了一环。
 *
 * 这一环做的事：收战后由插件自己发一条**最短**的用户消息，
 * 战报早已排在注入队列里，会贴在这条消息后面一起发出去，正文 AI 随即接写。
 *
 * 三条铁律（每条都对应一次真实会踩的坑）：
 *   1. 绝不覆盖玩家已经打好的字 —— 输入框非空就放弃，队列留着下次用。
 *   2. 绝不在宿主生成中再发一条 —— 会插队 / 二次生成，聊天记录直接乱。
 *   3. 任何一步失败都不吞战报 —— 队列不动，玩家下次发言照样带上。
 *
 * 这个模块不直接碰 DOM：send / pending / generating / inputDirty 全部由调用方注入，
 * 因此判定表可以在 node 里跑全量单测，不依赖酒馆环境。
 */

/** 自动发出那条消息的正文。要短、要中性，且不能像系统提示。 */
export const AUTO_TEXT = '（战斗结束）';

/** 两次自动发送之间的最短间隔：防手抖与二次回调。 */
export const COOLDOWN_MS = 3000;

/** 每个「不发」的理由都要能直接显示给玩家，不能只留英文码。 */
export const REASON_TEXT = {
    ok: '战报已发出，正文 AI 正在接着写',
    off: '自动回灌已关闭，战报会贴在你下一条消息后面',
    'no-pending': '没有待发战报，不需要发送',
    generating: '宿主正在生成回复，战报留在队列里，下次发言自动带上',
    'input-dirty': '输入框里已有你打的字，不替你发；战报留在队列里，下次发言自动带上',
    cooldown: '刚发过一次，战报留在队列里，下次发言自动带上',
    'send-failed': '没能替你发出（找不到发送框或被宿主拦下），战报留在队列里',
};

let lastAt = 0;
let lastReason = '';
let lastError = '';

/**
 * 纯判定：该不该自动发。
 * @param {object} env
 *   enabled     是否开启（false = 明确关闭）
 *   pending     队列里是否有待发块
 *   generating  宿主是否正在生成
 *   inputDirty  输入框里是否有玩家原话
 *   sinceLast   距上次自动发送的毫秒数（null = 从未发过）
 *   cooldownMs  冷却毫秒（缺省 COOLDOWN_MS）
 * @returns {{go:boolean, reason:string}}
 */
export function decideAutoReport(env = {}) {
    const e = env || {};
    if (e.enabled === false) return { go: false, reason: 'off' };
    if (!e.pending) return { go: false, reason: 'no-pending' };
    if (e.generating) return { go: false, reason: 'generating' };
    if (e.inputDirty) return { go: false, reason: 'input-dirty' };
    const cd = e.cooldownMs == null ? COOLDOWN_MS : Number(e.cooldownMs);
    if (e.sinceLast != null && Number(e.sinceLast) < cd) return { go: false, reason: 'cooldown' };
    return { go: true, reason: 'ok' };
}

const isFn = (f) => typeof f === 'function';

/**
 * 判定 + 执行。
 * @param {object} deps
 *   enabled / pending / generating / inputDirty：布尔或函数
 *   send(text)  → boolean   真正发出（缺省视为不可用，返回 false）
 *   text        自定义消息正文
 *   cooldownMs  冷却毫秒
 *   now()       取时间（测试可注入）
 * @returns {{ok:boolean, reason:string, note:string}}
 */
export function autoSendReport(deps = {}) {
    const d = deps || {};
    const read = (v) => (isFn(v) ? v() : v);
    const now = isFn(d.now) ? d.now() : Date.now();

    const env = {
        enabled: read(d.enabled) !== false,
        pending: !!read(d.pending),
        generating: !!read(d.generating),
        inputDirty: !!read(d.inputDirty),
        sinceLast: lastAt ? (now - lastAt) : null,
        cooldownMs: d.cooldownMs,
    };

    const verdict = decideAutoReport(env);
    if (!verdict.go) {
        lastReason = verdict.reason;
        return { ok: false, reason: verdict.reason, note: REASON_TEXT[verdict.reason] || verdict.reason };
    }

    let sent = false;
    try {
        sent = isFn(d.send) ? d.send(d.text || AUTO_TEXT) !== false : false;
    } catch (err) {
        lastError = String((err && err.message) || err);
        lastReason = 'send-failed';
        return { ok: false, reason: 'send-failed', note: REASON_TEXT['send-failed'] };
    }

    if (!sent) {
        lastReason = 'send-failed';
        return { ok: false, reason: 'send-failed', note: REASON_TEXT['send-failed'] };
    }

    lastAt = now;
    lastReason = 'ok';
    lastError = '';
    return { ok: true, reason: 'ok', note: REASON_TEXT.ok };
}

/** 诊断：上次为什么发/没发。 */
export function getAutoReportDiag() {
    return { lastAt, lastReason, lastError, text: AUTO_TEXT, cooldownMs: COOLDOWN_MS };
}

/** 测试用：清掉冷却与记录。 */
export function resetAutoReport() {
    lastAt = 0;
    lastReason = '';
    lastError = '';
}

export default { AUTO_TEXT, COOLDOWN_MS, REASON_TEXT, decideAutoReport, autoSendReport, getAutoReportDiag, resetAutoReport };
