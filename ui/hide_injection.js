/**
 * ui/hide_injection.js — 让注入块在聊天界面里「看不见」，但照常发给正文 AI
 * ============================================================================
 * 所有插件注入统一成一套外壳（core/injector.js）：
 *
 *   我把材料摆上砧台，抡起锤子。          ← 玩家原话（不留任何额外包裹）
 *
 *   <用户本轮输入>
 *   {{user}}
 *   </用户本轮输入>
 *   以下为工具插件执行结果，请将其视为已经发生的事实，……
 *
 *   以下是用户进行的生产制作操作，融入剧情叙事，注意进行相关变量更新
 *   <生产制作>
 *   ……
 *   </生产制作>
 *
 * 显示上只需两件事：
 *   1. 从「以下为工具插件执行结果」到消息结尾整段抹掉（后面全是注入）；
 *   2. 把 <用户本轮输入> 署名块整段抹掉（里面只有占位符，显示出来没意义）。
 * 结果是玩家只看到自己那句话，AI 拿到全文。
 *
 * 为什么能只抹显示、不抹发送：借用宿主的「正则」扩展，注册 markdownOnly 规则。
 *   - markdownOnly = true 且未声明 promptOnly 的规则，只在 isMarkdown 时应用
 *     （script.js 渲染消息时传了 isMarkdown:true）；
 *   - 拼 prompt 时（getRegexedString(mes, USER_INPUT) 不传 isMarkdown）不会应用
 *     —— 发送内容保持原样。
 * 也就是说：只改显示，不改任何发出去的东西。
 *
 * 全流程「尽力而为」：宿主没有正则扩展 / 被禁用 / 结构不符，静默返回 false。
 * 规则 id 固定，重复安装会原地更新而不是堆叠。
 */

export const HIDE_RULE_ID = 'woa-hide-injection';                 // 旧 id（v1.6 及以前），保留用于清理
export const HIDE_RULE_BODY = 'woa-hide-injection-body';          // 抹掉注入块（当前格式）
export const HIDE_RULE_BODY_WRAPPED = 'woa-hide-injection-body-wrapped'; // 抹掉 [插件工具执行结果] 外壳
export const HIDE_RULE_BODY_CALC = 'woa-hide-injection-body-calc'; // 抹掉注入块（v1.9 首版「计算结构」）
export const HIDE_RULE_BODY_OLD = 'woa-hide-injection-body-old';  // 抹掉注入块（v1.8 的 <插件注入>）
export const HIDE_RULE_WRAP = 'woa-hide-injection-wrap';          // 抹掉用户输入署名块
export const HIDE_RULE_NAME = '世界优化助手 · 隐藏注入块（仅显示，不影响发送）';

/** 从注入首句一直到消息结尾。锚点与 core/injector.js 的 HEADER 保持一致。 */
const FIND_BODY = '/\\n*以下为工具插件执行结果[\\s\\S]*$/';
/** v2.21 外层标记：从 [插件工具执行结果] 一直抹到消息结尾（含尾标）。 */
const FIND_BODY_WRAPPED = '/\\n*\\[插件工具执行结果\\][\\s\\S]*$/';
/** v1.9 首版措辞（「计算结构」），历史楼层里还留着。 */
const FIND_BODY_CALC = '/\\n*以下是工具插件计算结构[\\s\\S]*$/';
/** v1.8 的 <插件注入> 外壳（历史楼层里还留着）。 */
const FIND_BODY_OLD = '/\\n*<插件注入>[\\s\\S]*$/';
/** 整个 <用户本轮输入> 署名块（含里面的 {{user}}）。 */
const FIND_WRAP = '/\\n*<用户本轮输入>\\n[\\s\\S]*?\\n<\\/用户本轮输入>/g';
/** v1.7 的旧包裹格式，升级后顺手清掉存量。 */
const FIND_LEGACY_WRAP = '/\\n*\\n*<玩家本轮回复>\\n[\\s\\S]*?\\n<\\/玩家本轮回复>/g';

function ctxApi() {
    try { return globalThis.SillyTavern?.getContext?.() ?? {}; } catch (_) { return {}; }
}

/** 宿主是否具备可用的正则扩展（有 extension_settings.regex 且未禁用 regex 扩展）。 */
export function canHideInjection() {
    const ctx = ctxApi();
    const s = ctx.extensionSettings;
    if (!s || !Array.isArray(s.regex)) return false;
    if (Array.isArray(s.disabledExtensions) && s.disabledExtensions.indexOf('regex') !== -1) return false;
    return true;
}

/**
 * 诊断用：隐藏规则此刻的真实状态。
 */
export function getHideRuleState() {
    const ctx = ctxApi();
    const s = ctx.extensionSettings;
    const supported = !!(s && Array.isArray(s.regex));
    const disabledExt = !!(s && Array.isArray(s.disabledExtensions)
        && s.disabledExtensions.indexOf('regex') !== -1);
    const find = id => (supported ? s.regex.find(x => x && x.id === id) : null);
    const body = find(HIDE_RULE_BODY);
    const wrapped = find(HIDE_RULE_BODY_WRAPPED);
    const wrap = find(HIDE_RULE_WRAP);
    return {
        supported: supported && !disabledExt,
        disabledExt,
        installed: !!body && !!wrapped && !!wrap,
        active: !!body && body.disabled !== true && !!wrapped && wrapped.disabled !== true && !!wrap && wrap.disabled !== true,
        pattern: body ? body.findRegex : '',
    };
}

function buildRules() {
    const base = {
        scriptName: HIDE_RULE_NAME,
        trimStrings: [],
        // regex_placement.USER_INPUT = 1
        placement: [1],
        disabled: false,
        markdownOnly: true,     // 只作用于显示
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
    };
    return [
        Object.assign({}, base, { id: HIDE_RULE_BODY, findRegex: FIND_BODY, replaceString: '' }),
        Object.assign({}, base, { id: HIDE_RULE_BODY_WRAPPED, findRegex: FIND_BODY_WRAPPED, replaceString: '' }),
        Object.assign({}, base, { id: HIDE_RULE_BODY_CALC, findRegex: FIND_BODY_CALC, replaceString: '' }),
        Object.assign({}, base, { id: HIDE_RULE_BODY_OLD, findRegex: FIND_BODY_OLD, replaceString: '' }),
        Object.assign({}, base, { id: HIDE_RULE_WRAP, findRegex: FIND_WRAP, replaceString: '' }),
        Object.assign({}, base, { id: HIDE_RULE_WRAP + '-legacy', findRegex: FIND_LEGACY_WRAP, replaceString: '' }),
    ];
}

/**
 * 安装 / 更新隐藏规则。
 * @param {boolean} enabled false 时改为移除（玩家在设置页关掉）
 * @returns {boolean} 是否写入成功
 */
export function ensureHideRule(enabled = true) {
    const ctx = ctxApi();
    const s = ctx.extensionSettings;
    if (!s || !Array.isArray(s.regex)) return false;
    if (!enabled) return removeHideRule();
    if (Array.isArray(s.disabledExtensions) && s.disabledExtensions.indexOf('regex') !== -1) return false;

    // 清掉旧格式规则（v1.6 → v1.7 升级）
    const legacy = s.regex.findIndex(x => x && x.id === HIDE_RULE_ID);
    if (legacy !== -1) s.regex.splice(legacy, 1);

    buildRules().forEach(rule => {
        const i = s.regex.findIndex(x => x && x.id === rule.id);
        if (i === -1) s.regex.push(rule);
        else s.regex[i] = Object.assign({}, s.regex[i], rule);
    });

    try { ctx.saveSettingsDebounced?.(); } catch (_) { /* 宿主未暴露：下次刷新可能丢，但不影响本次 */ }
    console.info('[WOA] 已注册「隐藏注入块」显示规则（仅影响渲染）');
    return true;
}

/** 移除隐藏规则（关闭开关 / 卸载时调用）。 */
export function removeHideRule() {
    const ctx = ctxApi();
    const s = ctx.extensionSettings;
    if (!s || !Array.isArray(s.regex)) return false;
    let hit = false;
    [HIDE_RULE_BODY, HIDE_RULE_BODY_WRAPPED, HIDE_RULE_BODY_CALC, HIDE_RULE_BODY_OLD, HIDE_RULE_WRAP, HIDE_RULE_WRAP + '-legacy', HIDE_RULE_ID].forEach(id => {
        let i = s.regex.findIndex(x => x && x.id === id);
        while (i !== -1) { s.regex.splice(i, 1); hit = true; i = s.regex.findIndex(x => x && x.id === id); }
    });
    if (!hit) return false;
    try { ctx.saveSettingsDebounced?.(); } catch (_) { /* noop */ }
    console.info('[WOA] 已移除「隐藏注入块」显示规则');
    return true;
}

export default {
    ensureHideRule, removeHideRule, canHideInjection, getHideRuleState,
    HIDE_RULE_ID, HIDE_RULE_BODY, HIDE_RULE_BODY_WRAPPED, HIDE_RULE_BODY_CALC, HIDE_RULE_BODY_OLD, HIDE_RULE_WRAP,
};
