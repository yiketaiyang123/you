/**
 * core/world_pack_extract.js — 调一次插件 AI，把角色卡翻成世界规则包
 * ============================================================================
 * 这一步对应《开发核心原则》里的：
 *   「首次激活物品功能时，调取一次插件 AI，对角色卡世界背景进行一次分析，
 *     分析角色卡世界观、实力体系、物品品质划分、战斗属性转化等。」
 *
 * 为什么单独一个文件而不是塞进 world_pack.js：
 *   world_pack.js 是纯数据层（校验 / 存储 / 读取），可以在 node 里跑单测；
 *   这里要碰 API、transcript、thinking 遮罩，属于「任务编排」，混进去就测不动了。
 *
 * 边界：
 *   - 只发一次请求，不做重试风暴。失败就把可读原因交回去，调用方决定要不要重试。
 *   - 绝不阻断其它功能：抽不到就用内置刻度，游戏照常能玩。
 *   - 不写 MVU，结果只落插件存储。
 */

import { buildWorldPackPrompt } from '../prompts/index.js';
import { requestJson, describeError } from './api_client.js';
import { resolveSettingsForTask } from './task_settings.js';
import { recordSend, recordRecv, recordFail } from './transcript.js';
import { showThinking, hideThinking } from '../ui/thinking.js';
import { getActiveWorldbookName, worldInfoGet } from './st_adapter.js';
import { setPack, validatePack } from './world_pack.js';

/** 命中这些词的条目才可能含数值规则。纯本地筛选，不花一次 API。 */
const RULE_HINTS = /品质|品阶|阶位|稀有度|数值|属性|等级|层级|境界|公式|伤害|减免|暴击|检定|战斗|生产|技能|装备|道具/;

/** 明显是剧情/地理/势力的条目，即使命中关键词也不要（省上下文）。 */
const NOISE = /^\[DLC\]|势力|城市|城镇|地块|角色\]|事件\]|怪物生态|产业|组织\]/;

const MAX_ENTRIES = 12;
const PER_ENTRY_CHARS = 800;
const PROFILE_CHARS = 1500;

/* ------------------------------------------------------------------ 取料 */

function charOf(ctx) {
    try {
        const chid = ctx.characterId ?? ctx.this_chid ?? ctx.chid;
        const ch = Array.isArray(ctx.characters) ? ctx.characters[chid] : null;
        return ch || null;
    } catch (_) { return null; }
}

/** 角色卡摘要：只取与「这个世界怎么算数」有关的字段。 */
export function buildCardProfile(ctx) {
    const ch = charOf(ctx);
    if (!ch) return '';
    const d = ch.data || ch;
    const parts = [
        '名称：' + (d.name || ch.name || ''),
        d.description ? '设定：' + String(d.description) : '',
        d.personality ? '性格：' + String(d.personality) : '',
        d.scenario ? '场景：' + String(d.scenario) : '',
    ].filter(Boolean);
    return parts.join('\n').slice(0, PROFILE_CHARS);
}

/**
 * 从当前世界书里挑出可能含数值规则的条目正文。
 * 不调 AI：先按 comment 关键词过一遍，再去掉明显是地理/势力的。
 *
 * 放行策略按任务走（settings.worldbookByTask.worldpack）：
 *   none → 一条都不给（尊重玩家选择，结果会退回内置刻度并给出原因）
 *   pick → 只给玩家勾选的 uid
 *   all  → 全部（默认）
 */
export async function collectRuleEntries(io = {}) {
    const worldNameOf = typeof io.getWorldbookName === 'function' ? io.getWorldbookName : getActiveWorldbookName;
    const readWorld = typeof io.worldInfoGet === 'function' ? io.worldInfoGet : worldInfoGet;
    const rule = io.worldbookRule || { mode: 'all', uids: [] };
    const mode = String(rule.mode || 'all');
    const allow = new Set((Array.isArray(rule.uids) ? rule.uids : []).map(String));
    let worldName = '';
    try { worldName = worldNameOf() || ''; } catch (_) { worldName = ''; }
    if (!worldName) return { worldName: '', text: '', picked: [], note: 'no-worldbook' };
    if (mode === 'none') return { worldName, text: '', picked: [], note: 'wb-none' };

    let raw = null;
    try { raw = await readWorld(worldName); } catch (_) { raw = null; }
    if (!raw) return { worldName, text: '', picked: [], note: 'read-failed' };

    const entriesObj = raw.entries || raw;
    const keys = Array.isArray(entriesObj) ? entriesObj.map((_, i) => i) : Object.keys(entriesObj);
    const picked = [];
    for (let i = 0; i < keys.length; i++) {
        const e = entriesObj[keys[i]];
        if (!e || typeof e !== 'object') continue;
        if (e.disable === true) continue;
        const uid = String(e.uid ?? keys[i]);
        if (mode === 'pick' && !allow.has(uid)) continue;
        const name = String(e.comment || e.name || '');
        if (NOISE.test(name)) continue;
        if (!RULE_HINTS.test(name)) continue;
        const body = String(e.content || e.content_excerpt || '').trim();
        if (!body) continue;
        picked.push({ name, len: body.length, body: body.slice(0, PER_ENTRY_CHARS) });
        if (picked.length >= MAX_ENTRIES) break;
    }
    const text = picked.map(p => '【' + p.name + '】\n' + p.body).join('\n\n');
    return { worldName, text, picked: picked.map(p => ({ name: p.name, len: p.len })), note: mode === 'pick' && !picked.length ? 'wb-pick-empty' : '' };
}

/* ------------------------------------------------------------------ 解析 */

/**
 * 模型返回的可能是 ```json 围栏、或前后带解释。这里尽量抠出第一个完整对象。
 * 抠不出来就返回 null，由调用方报可读错误。
 */
export function parsePackJson(data) {
    if (data && typeof data === 'object') return data;   // requestJson 已解析
    const s = String(data == null ? '' : data).trim();
    if (!s) return null;

    // 去 markdown 围栏
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const body = fence ? fence[1].trim() : s;

    try { return JSON.parse(body); } catch (_) { /* 继续尝试截取 */ }

    const start = body.indexOf('{');
    if (start < 0) return null;
    // 从第一个 { 起做括号配平，跳过字符串内的括号
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < body.length; i++) {
        const c = body[i];
        if (inStr) {
            if (esc) { esc = false; continue; }
            if (c === '\\') { esc = true; continue; }
            if (c === '"') { inStr = false; }
            continue;
        }
        if (c === '"') { inStr = true; continue; }
        if (c === '{') depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0) {
                try { return JSON.parse(body.slice(start, i + 1)); } catch (_) { return null; }
            }
        }
    }
    return null;
}

/* ------------------------------------------------------------------ 主流程 */

/**
 * 抽取一次世界规则包并落盘。
 *
 * @param {object} deps
 *   getCtx()     () => SillyTavern context
 *   settings     插件设置（取任务模型配置）
 *   force        true 时即使已有包也重抽
 * @returns {Promise<{ok:boolean, pack?:object, errors:string[], warnings:string[], skipped?:string}>}
 */
export async function extractWorldPack(deps = {}) {
    const getCtx = typeof deps.getCtx === 'function' ? deps.getCtx : () => ({});
    const settings = deps.settings || {};
    // 可注入：单测用假响应跑通成功路径，不必消耗真 API，也不必连酒馆。
    const request = typeof deps.requestJson === 'function' ? deps.requestJson : requestJson;
    const record = {
        send: typeof deps.recordSend === 'function' ? deps.recordSend : recordSend,
        recv: typeof deps.recordRecv === 'function' ? deps.recordRecv : recordRecv,
        fail: typeof deps.recordFail === 'function' ? deps.recordFail : recordFail,
    };
    const ui = deps.ui !== false;      // node 里没有 document，测试会显式传 false
    const readWorld = typeof deps.worldInfoGet === 'function' ? deps.worldInfoGet : worldInfoGet;
    const worldNameOf = typeof deps.getWorldbookName === 'function' ? deps.getWorldbookName : getActiveWorldbookName;

    const ctx = getCtx() || {};
    const profile = buildCardProfile(ctx);
    if (!profile) {
        return { ok: false, errors: ['读不到角色卡（未选中角色或卡里没有设定文本）'], warnings: [] };
    }

    const rules = await collectRuleEntries({
        worldInfoGet: readWorld,
        getWorldbookName: worldNameOf,
        // 世界规则解析有自己独立的世界书放行策略（none / all / pick+uid）
        worldbookRule: (settings && settings.worldbookByTask && settings.worldbookByTask.worldpack) || { mode: 'all', uids: [] },
    });
    if (rules.note === 'wb-none') {
        return { ok: false, errors: ['世界规则解析任务的世界书放行被设成了「不加载」，没有可读的规则条目。请到设置 → 世界书条目选择里给该任务放行。'], warnings: [] };
    }
    if (!rules.text) {
        // 没有规则条目也能抽——全靠 CARD_PROFILE，抽出来的 quality/attr 多半是"generated"，
        // 但比完全没有强。这里只记 warning，不拦。
        console.warn('[WOA] 世界规则抽取：未在「' + (rules.worldName || '当前世界书') + '」里找到数值类条目，仅凭角色卡设定抽取');
    }

    const messages = buildWorldPackPrompt({
        profile,
        ruleEntries: rules.text || '（无）',
    });

    // 世界规则解析是战斗 / 物品 / 生产的前置任务，按核心原则必须有自己独立的
    // API 预设槽（settings.taskRoutes.worldpack），不与筛选任务共用。
    const eff = resolveSettingsForTask(settings, 'worldpack');

    let thinkingShown = false;
    try {
        if (ui) {
            try { showThinking('worldpack'); thinkingShown = true; } catch (_) { thinkingShown = false; }
        }
        await record.send('worldpack', messages, '模型 ' + (eff.model || '默认') + ' · ' + (eff.channel || 'auto'));

        let r = null;
        try {
            r = await request(messages, eff);
            await record.recv('worldpack', r && r.data, (r && r.latencyMs ? r.latencyMs + 'ms' : '?') + ' · 世界规则抽取');
        } catch (e) {
            await record.fail('worldpack', e);
            return { ok: false, errors: ['调用插件 AI 失败：' + describeError(e)], warnings: [] };
        }

        const json = parsePackJson(r && r.data);
        if (!json) {
            return { ok: false, errors: ['模型返回的不是合法 JSON（可到设置页看该任务的收发原文）'], warnings: [] };
        }

        const v = validatePack(json);
        if (!v.ok) {
            return { ok: false, errors: v.errors, warnings: v.warnings };
        }

        const saved = await setPack(json, 'extract');
        if (!saved.ok) {
            return { ok: false, errors: saved.errors, warnings: saved.warnings };
        }

        return {
            ok: true,
            pack: saved.pack,
            errors: [],
            warnings: saved.warnings.concat(
                rules.text ? [] : ['未找到世界书数值条目，部分数值为模型按基准生成']
            ),
            worldName: rules.worldName,
            picked: rules.picked,
        };
    } catch (e) {
        return { ok: false, errors: [describeError(e)], warnings: [] };
    } finally {
        if (thinkingShown) hideThinking();
    }
}

export default { extractWorldPack, buildCardProfile, collectRuleEntries, parsePackJson };
