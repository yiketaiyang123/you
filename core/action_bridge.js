/**
 * core/action_bridge.js — 界面动作 → 正文 AI 的「一次性附加」
 * ============================================================================
 * 场景：玩家在插件 UI 里点「装备 / 使用 / 加点」，这些操作必须让正文 AI 知道，
 * 否则它会写出「你手里还握着旧剑」这种前后矛盾的叙事。
 *
 * v1.9 起统一走 core/injector.js，按功能分块（与生产、战斗同一套外壳，各带各的提示）：
 *
 *   玩家自己敲的那句话
 *
 *   <用户本轮输入>
 *   {{user}}
 *   </用户本轮输入>
 *   以下是工具插件计算结构，请将其视为已经发生的事实，……
 *
 *   以下是用户对物品的使用与操作，注意进行相关变量更新
 *   <物品调整与使用>
 *   以下为玩家在装备栏的穿戴过程和既定结果：
 *   装备「霜刃」（右手），卸下了原位的「旧剑」
 *   </物品调整与使用>
 *
 * 为什么不再写扩展位 / 不再改输入框：
 *   - 输入框：玩家会看见，还会误改；
 *   - 扩展位：进的是 prompt，不在消息里，没法按「玩家回复」统一美化；
 *   - 追加到玩家消息尾部：AI 一定读到，正则一条规则盖住，格式全局一致。
 *
 * 三条硬规矩：不回显玩家原话（用 {{user}} 占位，省 token 也不套娃）；
 * 一块只讲一类事（AI 不会把装备加成跟生产检定串味）；只写发生了什么，不写数值。
 */

import { queueSection, pendingCount, getInjectorDiag } from './injector.js';

// 动作 → 场所.动作
const KIND_MAP = {
    equip: 'equip.equip',
    unequip: 'equip.unequip',
    use: 'bag.use',
    attr: 'attr.attr',
    craft: 'craft',
    battle: 'battle.battle',
    custom: 'custom',
};

let executor = null;         // (act) => Promise<{ok, summary, detail}>
let installed = false;
let lastError = '';

/** 由 index.js 注入：真正执行动作的函数（改 stat_data + 返回摘要）。 */
export function configureActionBridge(deps = {}) {
    if (typeof deps.execute === 'function') executor = deps.execute;
}

/** 兼容老接口：返回本轮还没贴出去的动作条数。 */
export function pendingActions() { return pendingCount(); }

/**
 * 执行并记录一次界面动作。
 * @param {object} act { kind:'equip'|'unequip'|'use'|'attr'|'craft'|'custom', name?, position?, times?, attr?, points?, text?, site? }
 */
export async function performAction(act) {
    if (!act || typeof act !== 'object') return { ok: false, reason: 'bad_action' };
    let result = { ok: true };
    if (typeof executor === 'function' && act.kind !== 'custom' && act.kind !== 'craft') {
        try {
            result = await executor(act) || { ok: true };
        } catch (e) {
            console.error('[WOA] 动作执行失败', act, e);
            return { ok: false, reason: 'executor_error', error: String(e && e.message || e) };
        }
        if (result.ok === false) return result;
    }

    const text = result.summary || act.text || '';
    if (text) {
        const key = act.site ? act.site : (KIND_MAP[act.kind] || 'custom');
        const ok = queueSection(key, [text]);
        if (!ok) lastError = 'empty';
    }
    return result;
}

/**
 * 挂事件。v1.7 之后真正的「贴到消息尾部」由 core/injector.js 负责，
 * 这里只保留一个幂等入口，避免多处 flush 造成重复。
 */
export function installActionBridge() {
    if (installed) return;
    installed = true;
}

export async function clearActions() {
    // 队列由 injector 统一管理；这里保留 API 供外部调用
    try {
        const mod = await import('./injector.js');
        mod.clearPending();
    } catch (e) { /* noop */ }
}

export function getActionBridgeDiag() {
    return { installed, hasExecutor: typeof executor === 'function', injector: getInjectorDiag(), lastError };
}
