/**
 * core/transcript.js — 本轮收发全文 + 运行日志（真实记录，非演示数据）
 * ============================================================================
 * 设计要点：
 *  - 三个任务名全站统一：filter（世界助手分析筛选任务）、daily（世界助手基础任务）、
 *    map（地图与空间探索任务）。设置页「数据与诊断」直接读取本模块。
 *  - 按聊天隔离（scopeFn 由入口注入），切换聊天不会把上一聊天的收发带到新聊天。
 *  - 所有导出函数内部 try/catch 且静默失败：记录是旁路能力，绝不能让收发/日志
 *    写入失败影响 v4.0 任务循环。
 *  - 长度与条数上限，防止长时间挂机把存储撑爆。
 *  - 兼容 TT Android 旧 WebView：不用 Array.at / Object.hasOwn / structuredClone。
 */
import { read, write } from './storage_manager.js';

export const TASKS = Object.freeze({
    filter: '世界助手分析筛选任务',
    daily: '世界助手基础任务',
    map: '地图与空间探索任务',
    // v2.8 补：这两个任务一直在跑，却没有登记名字，
    // 于是「本轮收发全文」里出现一行空白（label 为 undefined）。
    worldpack: '世界规则解析任务',
    lexicon: '物品词表编译任务',
});
export const TASK_KEYS = Object.freeze(['filter', 'daily', 'map', 'worldpack', 'lexicon']);

const KEY = 'transcript_v1';
const MAX_LOGS = 200;
let scopeFn = null;

/** 由入口注入当前聊天作用域函数（storage.chatScope(getCtx())）。 */
export function setTranscriptScope(fn) {
    scopeFn = (typeof fn === 'function') ? fn : null;
}

function scope() {
    try { return String(scopeFn?.() ?? 'global'); } catch (_) { return 'global'; }
}

function emptyData() {
    const tasks = {};
    for (const k of TASK_KEYS) {
        tasks[k] = { label: TASKS[k], send: '', recv: '', sendAt: 0, recvAt: 0, ok: false, meta: '' };
    }
    return { tasks, logs: [] };
}

async function load() {
    try {
        const d = await read(scope(), KEY, null);
        if (!d || typeof d !== 'object') return emptyData();
        const base = emptyData();
        for (const k of TASK_KEYS) {
            if (d.tasks && d.tasks[k] && typeof d.tasks[k] === 'object') {
                base.tasks[k] = { ...base.tasks[k], ...d.tasks[k], label: TASKS[k] };
            }
        }
        base.logs = Array.isArray(d.logs) ? d.logs.slice(0, MAX_LOGS) : [];
        return base;
    } catch (_) { return emptyData(); }
}

async function save(d) {
    try { await write(scope(), KEY, d); } catch (_) { /* 旁路失败静默 */ }
}

/** 文本原样返回：收发全文完整落盘，不做长度截断。 */
function clip(text) {
    return String(text ?? '');
}

export function estimateTokens(text) {
    // 粗略估算：中文按 1 字 1 token，英文按 4 字符 1 token，取上界。
    const t = String(text ?? '');
    if (!t) return '0';
    const zh = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
    const rest = t.length - zh;
    const n = Math.ceil(zh + rest / 4);
    return n >= 1000 ? (n / 1000).toFixed(1) + 'K' : String(n);
}

function serialize(value) {
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value, null, 2); } catch (_) { return String(value); }
}

/** 记录一次「发送」。无论之后成功或失败都先落一条，保证黑箱可查。 */
export async function recordSend(taskKey, payload, meta = '') {
    try {
        const d = await load();
        const t = d.tasks[taskKey];
        if (!t) return;
        t.send = clip(serialize(payload));
        t.sendAt = Date.now();
        t.recv = '';
        t.recvAt = 0;
        t.ok = false;
        t.meta = String(meta ?? '');
        await save(d);
    } catch (_) { /* noop */ }
}

/** 记录一次成功「接收」。 */
export async function recordRecv(taskKey, payload, meta = '') {
    try {
        const d = await load();
        const t = d.tasks[taskKey];
        if (!t) return;
        t.recv = clip(serialize(payload));
        t.recvAt = Date.now();
        t.ok = true;
        if (meta) t.meta = String(meta);
        await save(d);
        await log('i', taskKey, `完成 · ${meta || '解析通过'}`);
    } catch (_) { /* noop */ }
}

/** 记录一次失败（发送已存在，只补失败原因）。 */
export async function recordFail(taskKey, err, meta = '') {
    try {
        const d = await load();
        const t = d.tasks[taskKey];
        if (!t) return;
        t.recv = '（本次调用失败，未收到有效返回）\n' + clip(String(err?.message ?? err));
        t.recvAt = Date.now();
        t.ok = false;
        if (meta) t.meta = String(meta);
        await save(d);
        await log('e', taskKey, `失败 · ${clip(String(err?.message ?? err))}`);
    } catch (_) { /* noop */ }
}

/** 运行日志：level = i(信息) / w(警告) / e(错误)。 */
export async function log(level, taskKey, msg) {
    try {
        const d = await load();
        d.logs.unshift({
            ts: Date.now(),
            lv: ['i', 'w', 'e'].indexOf(level) >= 0 ? level : 'i',
            task: TASKS[taskKey] ?? String(taskKey ?? ''),
            msg: String(msg ?? '').slice(0, 400),
        });
        if (d.logs.length > MAX_LOGS) d.logs.length = MAX_LOGS;
        await save(d);
    } catch (_) { /* noop */ }
}

export async function getTranscript() { return load(); }

export async function getLogs(limit = MAX_LOGS) {
    const d = await load();
    return d.logs.slice(0, limit);
}

export async function clearLogs() {
    const d = await load();
    d.logs = [];
    await save(d);
}

/** 供「完全重置」调用：清空收发全文与日志。 */
export async function clearTranscript() {
    await save(emptyData());
}

export default {
    TASKS, TASK_KEYS, setTranscriptScope, estimateTokens,
    recordSend, recordRecv, recordFail, log,
    getTranscript, getLogs, clearLogs, clearTranscript,
};
