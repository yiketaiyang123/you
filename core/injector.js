/**
 * core/injector.js — 玩家回复尾部注入通道（v1.9）
 * ============================================================================
 * 玩家点发送之后，插件把这一轮攒下的操作**追加到他那句话后面**。
 * 玩家看不见（宿主正则隐藏），正文 AI 全文读到。
 *
 * 最终形态（用户 2026-12-09 定稿，一个功能一个块，各带各的提示）：
 *
 *   我把材料摆上砧台，抡起锤子。              ← 玩家原话：零包裹、不回显
 *
 *   <用户本轮输入>
 *   {{user}}（写入前按 persona 替换）
 *   </用户本轮输入>
 *   [插件工具执行结果]
 *   以下为工具插件执行结果，请将其视为已经发生的事实，融入接下来的剧情叙事中，并注意变量更新:
 *
 *   以下是用户进行的生产制作操作，融入剧情叙事，注意进行相关变量更新
 *   <生产制作>
 *   {{user}}消耗霜铁锭×2、冰髓×1，成功以锻造之法制作【霜铁长剑】（稀有），成色极佳，几无瑕疵。
 *   （制作检定：力量 20 + 力量检定 5 + 生产检定 7 + d20 12 = 44 ／ DC 23；精益求精）
 *   </生产制作>
 *   [插件工具执行结果]
 *
 *   以下是用户对物品的使用与操作，注意进行相关变量更新
 *   <物品调整与使用>
 *   以下为玩家在装备栏的穿戴过程和既定结果：
 *   装备「霜刃」（右手），卸下了原位的「旧剑」
 *   </物品调整与使用>
 *
 *   请根据以下战斗数据与结构融入叙事，根据叙事要求生成一段流畅的战斗叙事，并进行相关变量更新
 *   <战斗数据与结果>
 *   ……
 *   </战斗数据与结果>
 *
 * 四层各管一件事，不互相顶班：
 *   HEADER   —— 定性：这是插件的计算结果，是既成事实，不是玩家在说话。
 *   功能 lead —— 指令：这一类操作要怎么写进叙事、要不要更新变量。
 *   小节标签  —— 边界：AI 一眼看出哪段属于哪类操作。
 *   场所句    —— 定位：只在「装备/使用」这类短句前补一句「在哪儿、干了什么」。
 *              生产、战斗的正文自带主谓宾，不需要，就不加。
 *
 * 为什么不用 <插件注入> 大包裹：外层标签会把「生产」「物品」「战斗」压成一坨，
 * AI 拿到的是一段混合指令，分不清哪个数值属于哪件事。按功能切块后，每块自带语境。
 *
 * 幂等：同一条消息重复处理不叠加（先剥旧尾巴再重贴）。
 * 只作用于「最后一条是玩家消息」的情形；重抽（regenerate）不重复贴。
 */

/** 玩家输入的署名块。里面只放占位符，不回显原话（省 token，也不套娃）。 */
export const WRAP_OPEN = '<用户本轮输入>';
export const WRAP_CLOSE = '</用户本轮输入>';
export const WRAP_BODY = '{{user}}';

/** 全局首句：所有功能块共用。正则以此为锚点，改字必须同步 ui/hide_injection.js。 */
export const HEADER = '以下为工具插件执行结果，请将其视为已经发生的事实，'
    + '融入接下来的剧情叙事中，并注意变量更新:';

/** 插件执行结果的外壳标记：结构给 AI 看，玩家端由隐藏正则整段抹掉。 */
export const INJECT_OPEN = '[插件工具执行结果]';
export const INJECT_CLOSE = '[插件工具执行结果]';

/** v1.9 首版措辞（「以下是工具插件计算结构」），只用于清理存量消息。 */
const HEADER_OLD = '以下是工具插件计算结构';

/**
 * 功能组：lead = 这一类的注入提示，tag = 小节标签。
 * siteLine：是否在正文前补一句场所句（短句操作需要，自足的长句不需要）。
 */
export const GROUPS = {
    craft: {
        // 插件只产出「原型」（名称/类型/品质/成色），详细介绍由正文 AI 补全 ——
        // 这句话必须留在 lead 里，否则 AI 会把【霜铁长剑】当成已经有全文的物品照抄。
        lead: '以下是用户进行的生产制作操作。插件工具输出的物品仅是原型；你必须遵循物品技能生成协议，为物品赋予完整的名字、描述与效果。必须保留并写明消耗材料、消耗资源（HP/MP/SP）、获得经验、制作时间；若获得物品时，请完善物品的详细属性与介绍，融入剧情叙事，注意进行相关变量更新',
        tag: '生产制作',
        siteLine: false,
    },
    item: {
        lead: '以下是用户对物品的使用与操作，注意进行相关变量更新',
        tag: '物品调整与使用',
        siteLine: true,
    },
    battle: {
        lead: '请根据以下战斗数据与结构融入叙事，根据叙事要求生成一段流畅的战斗叙事，请按战斗结果收尾，若获得物品时，请完善物品的详细属性与介绍，注意变量更新。',
        tag: '战斗数据与结果',
        siteLine: false,
    },
    attr: {
        lead: '以下是用户对角色的属性分配操作，注意进行相关变量更新',
        tag: '属性分配',
        siteLine: false,
    },
    shop: {
        lead: '以下是用户与商人的交易过程，注意进行相关变量更新',
        tag: '交易结算',
        siteLine: false,
    },
    rest: {
        lead: '以下是用户的一次休整，注意进行相关变量更新',
        tag: '休整恢复',
        siteLine: false,
    },
    custom: {
        lead: '以下是用户的附加操作，注意进行相关变量更新',
        tag: '附加操作',
        siteLine: false,
    },
};

/** 动作 → 功能组。同组的多条操作合并进同一个块。 */
const GROUP_OF = {
    craft: 'craft',
    equip: 'item', unequip: 'item', bag: 'item', use: 'item', item: 'item',
    battle: 'battle',
    attr: 'attr',
    shop: 'shop',
    rest: 'rest',
    custom: 'custom',
};

/** 场所词：让正文 AI 知道「在哪儿做的」。 */
const SITE = {
    craft: '制作台',
    equip: '装备栏',
    bag: '行囊',
    battle: '战场',
    attr: '属性面板',
    shop: '商铺',
    rest: '营地',
    custom: '工作台',
};

/** 动作词。 */
const ACT = {
    craft: '生产',
    equip: '穿戴',
    unequip: '卸下',
    bag: '使用',
    use: '使用',
    battle: '战斗',
    attr: '加点',
    shop: '交易',
    rest: '休整',
    custom: '操作',
};

/** v1.8 的旧外壳，只用于清理存量消息（升级后历史楼层里还留着）。 */
const LEGACY_BLOCK_OPEN = '<插件注入>';
const LEGACY_HEAD = '以下为玩家在';

/** v1.7 的旧包裹。 */
const LEGACY_WRAP_OPEN = '<玩家本轮回复>';
const LEGACY_WRAP_CLOSE = '</玩家本轮回复>';

let pending = [];          // [{ group, blocks: [text] }]，按首次出现顺序
let getCtxRef = null;      // () => SillyTavern context
let installed = false;
let lastError = '';
let lastFlush = { ok: false, at: 0, index: -1 };

/* ---------------------------------------------------------------- 组装 */

/** 'equip.unequip' → { group:'item', siteKey:'equip', actKey:'unequip' } */
function parseKind(kind) {
    const key = String(kind || 'custom').trim() || 'custom';
    const dot = key.indexOf('.');
    const siteKey = dot >= 0 ? key.slice(0, dot) : key;
    const actKey = dot >= 0 ? key.slice(dot + 1) : key;
    const group = GROUP_OF[actKey] || GROUP_OF[siteKey] || 'custom';
    return { group, siteKey, actKey };
}

/**
 * 一段正文。短句操作（装备/卸下/使用）前面补一句场所定位，
 * 长句操作（生产/战斗）正文自足，不补。
 */
export function section(kind, lines) {
    const body = Array.isArray(lines)
        ? lines.map(x => String(x == null ? '' : x)).filter(s => s.trim()).join('\n')
        : String(lines == null ? '' : lines).trim();
    if (!body) return '';

    const { group, siteKey, actKey } = parseKind(kind);
    const g = GROUPS[group] || GROUPS.custom;
    if (!g.siteLine) return body;

    const site = SITE[siteKey] || SITE.custom;
    const act = ACT[actKey] || ACT[siteKey] || ACT.custom;
    return `以下为玩家在${site}的${act}过程和既定结果：\n${body}`;
}

/** 功能组 → 「lead / <标签> / 正文 / </标签>」 */
export function assemble(group, blocks) {
    const g = GROUPS[group] || GROUPS.custom;
    const body = (blocks || []).filter(Boolean).join('\n\n');
    if (!body) return '';
    return [`${g.lead}`, `<${g.tag}>`, body, `</${g.tag}>`].join('\n');
}

/** 旧接口兼容：把若干段已拼好的正文包成一个块（默认 custom）。 */
export function wrapBlock(blocks, group = 'custom') {
    return assemble(group, blocks);
}

/** 把 pending 项按功能组归并（同组进同一块，保持首次出现顺序）。 */
function groupItems(items) {
    const out = [];
    const at = new Map();
    (items || []).forEach(it => {
        if (!it) return;
        const group = typeof it === 'string' ? 'custom' : (it.group || 'custom');
        const blocks = typeof it === 'string' ? [it] : (it.blocks || []);
        const clean = blocks.filter(b => b && String(b).trim());
        if (!clean.length) return;
        if (!at.has(group)) { at.set(group, out.length); out.push({ group, blocks: [] }); }
        const slot = out[at.get(group)];
        clean.forEach(b => { if (slot.blocks.indexOf(b) < 0) slot.blocks.push(b); });
    });
    return out;
}

/** 剥掉上一次注入的尾巴，还原本来的内容（用于幂等重贴）。 */
export function stripInjection(mes) {
    let base = String(mes == null ? '' : mes);

    // 锚点之前一律保留，锚点之后（含锚点前的空行）全丢
    const cutAt = (anchor) => {
        const k = base.indexOf(anchor);
        if (k < 0) return false;
        base = base.slice(0, k).replace(/[ \t\r\n]+$/, '');
        return true;
    };

    // 1) 当前格式：全局首句到消息结尾；外壳标记也要一起清掉
    cutAt(INJECT_OPEN);
    cutAt(HEADER);
    // 2) v1.9 首版措辞（「计算结构」）
    cutAt(HEADER_OLD);
    // 3) v1.8 的 <插件注入> 外壳
    cutAt(LEGACY_BLOCK_OPEN);
    // 4) v1.7 的裸引导语格式
    cutAt(LEGACY_HEAD);

    // 5) 用户输入署名块
    base = base.replace(/\n*<用户本轮输入>\n[\s\S]*?\n<\/用户本轮输入>/g, '');

    // 6) v1.7 的包裹（整条只剩包裹时解包）
    const m = base.match(/^<玩家本轮回复>\n([\s\S]*?)\n<\/玩家本轮回复>$/);
    if (m) base = m[1];

    return base.replace(/[ \t]+$/, '');
}

/** 宿主里 {{user}} 的当前值；取不到就保留占位符（旧测试/离线调用不崩）。 */
function userNameText() {
    try {
        const c = safeCtx() || {};
        return String(c.name1 || c.user_name || c.username || c.user || '{{user}}');
    } catch (_) {
        return '{{user}}';
    }
}

/** 玩家原话 + N 块注入 → 最终存进 mes 的整条消息。 */
export function compose(rawMes, items) {
    const base = stripInjection(rawMes).trim();
    const groups = groupItems(items);

    // 没有注入：一个字都不该多出来
    if (!groups.length) return base;

    const body = groups.map(g => assemble(g.group, g.blocks)).filter(Boolean).join('\n\n');
    if (!body) return base;

    // 宿主没有把 {{user}} 替换进用户消息；这里按当前 persona 显式填充。
    // 取不到 persona 时保留占位符，避免离线测试与旧宿主把名字写成空串。
    const uname = userNameText();
    const resolved = String(body).replace(/\{\{user\}\}/g, uname);
    const wrapBody = WRAP_BODY.replace(/\{\{user\}\}/g, uname);

    // 注意换行位置：</用户本轮输入> 与首句紧贴，首句之后空一行再接第一个功能块。
    const head = [
        `${base ? base + '\n\n' : ''}${WRAP_OPEN}`,
        wrapBody,
        WRAP_CLOSE,
        INJECT_OPEN,
        HEADER,
        '',
        resolved,
        INJECT_CLOSE,
    ].join('\n');

    return head;
}

/* ---------------------------------------------------------------- 排队 */

function pushPending(group, text) {
    if (!text || !String(text).trim()) return false;
    const slot = pending.find(p => p.group === group);
    if (slot) slot.blocks.push(text);
    else pending.push({ group, blocks: [text] });
    if (pending.length > 12) pending = pending.slice(-12);
    return true;
}

/** 攒一段，等玩家发消息时贴上去。 */
export function queueSection(kind, lines) {
    const { group } = parseKind(kind);
    return pushPending(group, section(kind, lines));
}

/** 直接贴一段已经拼好的正文（老接口用，归入 custom 组）。 */
export function queueRaw(text) {
    return pushPending('custom', String(text || '').trim());
}

export function takePending() {
    const out = pending.map(p => ({ group: p.group, blocks: p.blocks.slice() }));
    pending = [];
    return out;
}

/** 看一眼队列（不消费）。给控制台预览与诊断用。 */
export function peekPending() {
    return pending.map(p => ({ group: p.group, blocks: p.blocks.slice() }));
}

export function pendingCount() { return pending.reduce((n, p) => n + p.blocks.length, 0); }

export function clearPending() { pending = []; }

/* ---------------------------------------------------------------- 落地 */

function findLastUserIndex(chat) {
    for (let i = chat.length - 1; i >= 0; i--) {
        const m = chat[i];
        if (m && (m.is_user || m.isUser)) return i;
    }
    return -1;
}

/**
 * 把攒下的块贴到「最后一条玩家消息」后面。
 * @returns {boolean} 是否贴成功
 */
export function flush() {
    if (!pending.length) return false;
    const ctx = safeCtx();
    const chat = ctx && Array.isArray(ctx.chat) ? ctx.chat : null;
    if (!chat || !chat.length) { lastError = 'no-chat'; return false; }

    const idx = findLastUserIndex(chat);
    // 只有在「最后一条就是玩家消息」且确实还没生成回复时才贴，
    // 否则会改到历史楼层（重抽/继续生成时尤其危险）。
    if (idx < 0 || idx !== chat.length - 1) { lastError = 'not-tail'; return false; }

    const msg = chat[idx];
    const before = String(msg.mes || '');
    const after = compose(before, pending);
    if (after === before) { pending = []; return false; }

    msg.mes = after;
    pending = [];
    lastError = '';
    lastFlush = { ok: true, at: Date.now(), index: idx };

    persist(chat, idx);
    rerender(idx, msg);
    return true;
}

/** 强制把某条消息重贴（UI 里改了数据后重新同步用）。 */
export function flushInto(index) {
    const ctx = safeCtx();
    const chat = ctx && Array.isArray(ctx.chat) ? ctx.chat : null;
    if (!chat || !chat[index]) return false;
    const msg = chat[index];
    msg.mes = compose(msg.mes, pending);
    pending = [];
    persist(chat, index);
    rerender(index, msg);
    return true;
}

function persist(chat, idx) {
    try {
        const ctx = safeCtx();
        if (typeof ctx.saveChat === 'function') { ctx.saveChat(); return; }
    } catch (e) { /* noop */ }
    try { if (typeof globalThis.saveChat === 'function') globalThis.saveChat(); } catch (e) { /* noop */ }
}

function rerender(idx, msg) {
    // 宿主不同版本 API 不一：能刷就刷，刷不动也不影响发给 AI 的内容。
    try {
        if (typeof globalThis.updateMessageBlock === 'function') {
            globalThis.updateMessageBlock(idx, msg);
            return;
        }
    } catch (e) { /* noop */ }
    try {
        const ctx = safeCtx();
        if (typeof ctx.updateMessageBlock === 'function') ctx.updateMessageBlock(idx, msg);
    } catch (e) { /* noop */ }
}

function safeCtx() {
    try { return (getCtxRef && getCtxRef()) || {}; } catch (e) { return {}; }
}

/* ---------------------------------------------------------------- 挂载 */

/**
 * @param {object} deps
 *   deps.bus     宿主事件总线
 *   deps.ET      事件名表（缺省用字符串常量）
 *   deps.getCtx  () => context
 */
const unsubscribers = [];
export function teardownInjector() {
    for (const off of unsubscribers.splice(0)) {
        try { off(); } catch (_) { /* host already detached */ }
    }
    clearPending();
    getCtxRef = null;
    installed = false;
}

export function installInjector(deps = {}) {
    if (installed) return { ok: true, already: true };
    getCtxRef = typeof deps.getCtx === 'function' ? deps.getCtx : null;
    const bus = deps.bus;
    if (!bus || typeof bus.on !== 'function') {
        lastError = 'no-bus';
        return { ok: false, reason: 'no-bus' };
    }
    const ET = deps.ET || {};
    const on = (n, fn) => { if (!n) return; try {
        const off = bus.on(n, fn);
        unsubscribers.push(typeof off === 'function' ? off : () => bus.off?.(n, fn));
    } catch (e) { /* 版本差异 */ } };

    // 玩家点发送：此刻消息刚进 chat，直接贴（同步，生成流程还没开始读 chat）
    on(ET.MESSAGE_SENT || 'message_sent', () => {
        try { flush(); } catch (e) { console.warn('[WOA] 注入失败', e); }
    });

    // 兜底：有的宿主 MESSAGE_SENT 早于消息入列。生成前一定已经入列了，再试一次。
    on(ET.GENERATION_AFTER_COMMANDS || 'GENERATION_AFTER_COMMANDS', () => {
        try { flush(); } catch (e) { /* noop */ }
    });

    // AI 回复落楼：本轮的块已经消费完，清空，避免下一轮重复
    on(ET.MESSAGE_RECEIVED || 'message_received', () => { pending = []; });

    // 换聊天：旧动作不该跟过去
    on(ET.CHAT_CHANGED || 'chat_id_changed', () => { pending = []; });

    installed = true;
    return { ok: true };
}

export function getInjectorDiag() {
    return { installed, pending: pending.length, blocks: pendingCount(), lastError, lastFlush };
}

export default {
    section, assemble, wrapBlock, compose, stripInjection, queueSection, queueRaw, takePending, peekPending,
    flush, flushInto, clearPending, installInjector, getInjectorDiag,
    WRAP_OPEN, WRAP_CLOSE, WRAP_BODY, HEADER, INJECT_OPEN, INJECT_CLOSE, GROUPS,
    // 旧名保留，避免老调用点炸；值已不参与组装
    BLOCK_OPEN: LEGACY_BLOCK_OPEN, BLOCK_CLOSE: '</插件注入>',
};
