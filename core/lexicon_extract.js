/**
 * core/lexicon_extract.js — 调一次插件 AI，产出「本世界物品词表 + 生成协议」
 * ============================================================================
 * 与 world_pack_extract 的分工：
 *   世界规则包 = 数值刻度（品质区间、层级系数、伤害模型）→ 决定「怎么算」
 *   物品词表   = 用词映射（引擎 id ↔ 本世界术语）    → 决定「怎么写才读得到」
 * 两者共用同一份输入（角色卡 + 世界书规则条目），但各自独立一次调用、独立预设、
 * 独立放行策略（核心原则第 12 条）。
 *
 * 失败不阻断：没有词表，物品照样能读（按字段别名），只是正文 AI 写不出可结算词。
 */

import { buildLexiconPrompt } from '../prompts/index.js';
import { renderCombatSchema } from './combat_schema.js';
import { requestJson, describeError } from './api_client.js';
import { resolveSettingsForTask } from './task_settings.js';
import { recordSend, recordRecv, recordFail } from './transcript.js';
import { showThinking, hideThinking } from '../ui/thinking.js';
import { buildCardProfile, collectRuleEntries, parsePackJson } from './world_pack_extract.js';
import { getActiveWorldbookName, worldInfoGet } from './st_adapter.js';
import { setLexicon } from './lexicon_store.js';

/**
 * @param {object} deps
 *   getCtx()       () => SillyTavern context
 *   settings       插件设置
 *   force          true 时即使已有词表也重编
 *   requestJson    单测注入的假请求
 *   ui             false 时不动 DOM（node 测试）
 *   onReady(lex)   成功后的回调（入口用它把协议写进世界书）
 */
export async function extractLexicon(deps = {}) {
    const getCtx = typeof deps.getCtx === 'function' ? deps.getCtx : () => ({});
    const settings = deps.settings || {};
    const request = typeof deps.requestJson === 'function' ? deps.requestJson : requestJson;
    const record = {
        send: typeof deps.recordSend === 'function' ? deps.recordSend : recordSend,
        recv: typeof deps.recordRecv === 'function' ? deps.recordRecv : recordRecv,
        fail: typeof deps.recordFail === 'function' ? deps.recordFail : recordFail,
    };
    const ui = deps.ui !== false;
    const readWorld = typeof deps.worldInfoGet === 'function' ? deps.worldInfoGet : worldInfoGet;
    const worldNameOf = typeof deps.getWorldbookName === 'function' ? deps.getWorldbookName : getActiveWorldbookName;

    const ctx = getCtx() || {};
    const profile = buildCardProfile(ctx);
    if (!profile) return { ok: false, errors: ['读不到角色卡（未选中角色，或卡里没有设定文本）'], warnings: [] };

    const wbRule = (settings && settings.worldbookByTask && settings.worldbookByTask.lexicon)
        || (settings && settings.worldbookByTask && settings.worldbookByTask.worldpack)
        || { mode: 'all', uids: [] };
    const rules = await collectRuleEntries({
        worldInfoGet: readWorld,
        getWorldbookName: worldNameOf,
        worldbookRule: wbRule,
    });

    // 能力清单由代码导出，模型只能照着翻词，不能改 id
    let schemaText = '';
    try { schemaText = renderCombatSchema(); } catch (e) { schemaText = ''; }
    if (!schemaText) return { ok: false, errors: ['能力清单渲染失败（代码问题，不是模型问题）'], warnings: [] };

    const messages = buildLexiconPrompt({
        profile,
        ruleEntries: rules.text || '（无）',
        combatSchema: schemaText,
        settings,
    });
    const eff = resolveSettingsForTask(settings, 'lexicon');

    let thinkingShown = false;
    try {
        if (ui) { try { showThinking('lexicon'); thinkingShown = true; } catch (_) { thinkingShown = false; } }
        await record.send('lexicon', messages, '模型 ' + (eff.model || '默认') + ' · ' + (eff.channel || 'auto'));

        let r = null;
        try {
            r = await request(messages, eff);
            await record.recv('lexicon', r && r.data, (r && r.latencyMs ? r.latencyMs + 'ms' : '?') + ' · 物品词表编译');
        } catch (e) {
            await record.fail('lexicon', e);
            return { ok: false, errors: ['调用插件 AI 失败：' + describeError(e)], warnings: [] };
        }

        const json = parsePackJson(r && r.data);
        if (!json) return { ok: false, errors: ['模型返回的不是合法 JSON（可到设置页看该任务的收发原文）'], warnings: [] };

        const saved = await setLexicon(json, 'extract');
        if (!saved.ok) return { ok: false, errors: saved.errors, warnings: saved.warnings };

        // 成功才回调（把协议写进世界书）；失败绝不留半条协议
        if (typeof deps.onReady === 'function') {
            try { await deps.onReady(saved.lexicon); } catch (e) { console.warn('[WOA] 协议注入失败', e); }
        }

        return {
            ok: true,
            lexicon: saved.lexicon,
            errors: [],
            warnings: saved.warnings.concat(rules.text ? [] : ['未找到世界书规则条目，词表可能缺少本世界原词']),
            worldName: rules.worldName,
            picked: rules.picked,
        };
    } catch (e) {
        return { ok: false, errors: [describeError(e)], warnings: [] };
    } finally {
        if (thinkingShown) hideThinking();
    }
}

export default { extractLexicon };
