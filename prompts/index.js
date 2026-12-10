/**
 * 提示词统一门面 —— v6.0 口径（用户重构的三份提示词：外壳 / 地图与空间维护插槽 / 建图）
 * ============================================================================
 *  1) 世界助手基础任务 = 【纯容器】。代码把「已激活功能插槽全文」拼进
 *     {{ACTIVE_MODULE_SLOTS}}（插槽在 SYSTEM 段）；插槽自带的数据块
 *     {{INPUT_MAP_STATE}} 由代码填成 JSON 后随插槽一起拼入。
 *  2) <前文剧情>（{{CHAT_CONTEXT_JSON}}）只放本轮之前的楼层；<本轮用户输入>
 *     （{{user_input}}，注意是小写）单独给，历史层数为 0 时也在。
 *  3) 【短路规则】：功能开关集合为空 -> 返回 null，工程侧直接跳过 API（0 token）。
 *  4) 破限头部 {{JAILBREAK_HEADER}} 拼在 SYSTEM 段最前；附加设定 {{ADDITIONAL_SETTINGS}}
 *     填进模板里的标签；两者都做防注入清洗。
 *  5) 地图与空间探索任务（建图）：输入【只有两项】——角色卡世界书 + 当前楼层正文
 *     原始文本（保留结尾 MAP_SIGNAL 注释）。
 *  6) 插件 AI 输出单一 JSON；给正文 AI 的文本在 director_guide 字段里，由
 *     buildMainInjection() 清洗、补 {方向}、包 <地图节点信息> / <场景信息>。
 *
 * 所有资产由 tools/build_prompts.py 从 source/*.txt 编译，运行时零 fetch。
 * 不使用 Array.at / Object.hasOwn / structuredClone（Android 旧 WebView 缺失）。
 */
import filterInit from './filter_init.js';
import dailyMaintenance from './daily_maintenance.js';
import dailyMaintenanceFast from './daily_maintenance_fast.js';
import slotMapExplore from './slot_map_explore.js';
import slotMapExploreFast from './slot_map_explore_fast.js';
import closedMapGen from './closed_map_gen.js';
import worldbookBridge from './worldbook_bridge.js';
import bridgeCombat from './bridge_combat.js';
import worldPackInit from './world_pack_init.js';
import itemLexiconMap from './item_lexicon_map.js';
import itemGenProtocol from './item_gen_protocol.js';
import { buildDirectionLines, nearbyOf, bfsReachable, nodeHasRemaining, directionBetween } from '../core/state_machine.js';
import { renderGuide, resolveContentMarks } from '../core/schema_validator.js';

/**
 * 世界规则包初始化（战斗 / 物品 / 生产的数值来源）。
 * 输入只有两块文本，输出单一 JSON；不参与常驻管线，只在首次解析或玩家手动重解析时调用。
 *
 * @param {object} input
 *   profile     角色卡 name + description + personality + scenario 摘要
 *   ruleEntries 从世界书筛出的「数值 / 品质 / 属性 / 等级 / 公式」条目正文拼接
 * @returns {Array<{role:string, content:string}>}
 */
export function buildWorldPackPrompt(input = {}) {
    const asset = worldPackInit;
    const profile = String(input.profile || '（无）').slice(0, 4000);
    const ruleEntries = String(input.ruleEntries || '（无）').slice(0, 12000);
    return [
        { role: 'system', content: fill(asset.SYSTEM, {}) },
        { role: 'user', content: fill(asset.USER, { CARD_PROFILE: profile, RULE_ENTRIES: ruleEntries }) },
    ];
}

/**
 * 物品词表编译：把引擎能力清单翻成本世界用词，并产出可直接注入的生成协议。
 * 输入四块：角色卡摘要、世界书规则条目、引擎能力清单（代码导出，模型不许改）、
 * 该任务的破限头部与附加设定。
 *
 * @returns {Array<{role:string, content:string}>}
 */
export function buildLexiconPrompt(input = {}) {
    const asset = itemLexiconMap;
    const profile = String(input.profile || '（无）').slice(0, 4000);
    const rules = String(input.ruleEntries || '（无）').slice(0, 12000);
    const schema = String(input.combatSchema || '（无）').slice(0, 8000);
    const cv = customVars(input.settings, 'lexicon');
    return [
        { role: 'system', content: fill(asset.SYSTEM, cv) },
        { role: 'user', content: fill(asset.USER, {
            // 背景设定里同时给「规则条目」与「角色卡摘要」：
            // 前者决定词表（品质/属性/行业），后者补题材与语体。
            ACTIVE_WORLDBOOK: (rules && rules !== '（无）') ? rules : profile,
            COMBAT_SCHEMA: schema,
            ADDITIONAL_SETTINGS: cv.ADDITIONAL_SETTINGS,
        }) },
    ];
}

export const ASSETS = {
    filter_init: filterInit,
    daily_maintenance: dailyMaintenance,
    daily_maintenance_fast: dailyMaintenanceFast,
    slot_map_explore: slotMapExplore,
    slot_map_explore_fast: slotMapExploreFast,
    closed_map_gen: closedMapGen,
    worldbook_bridge: worldbookBridge,
    bridge_combat: bridgeCombat,
    world_pack_init: worldPackInit,
    item_lexicon_map: itemLexiconMap,
    item_gen_protocol: itemGenProtocol,
};

// v6.0：外壳的 {{user_input}} 是小写，占位符名不再只认大写
const PLACEHOLDER_RE = /\{\{([A-Za-z0-9_]+)\}\}/g;

// 模块级当前设置兜底：桥接注入 / 分类器等非管线路径调用 build* 时不必层层透传。
// index.js 在 boot 与 saveSettings 时调用 setActiveSettings 同步。
let activeSettings = null;
export function setActiveSettings(s) { activeSettings = (s && typeof s === 'object') ? s : null; }
export function getActiveSettings() { return activeSettings; }

/** 替换 {{KEY}}；缺失键置空串并 warn（便于排查契约漂移）。插入文本里的 {{}} 不会被二次展开。 */
export function fill(template, vars) {
    return String(template ?? '').replace(PLACEHOLDER_RE, (whole, key) => {
        if (Object.prototype.hasOwnProperty.call(vars, key)) {
            const v = vars[key];
            return v === null || v === undefined ? '' : String(v);
        }
        console.warn('[WOA][prompts] 未提供的占位符 ' + key + '，已置空');
        return '';
    });
}

/** 安全 JSON 串（塞进 <INPUT_*> 标签，避免 </ 提前闭合）。 */
export function safeJson(value) {
    return JSON.stringify(value ?? null).replace(/<\//g, '<\\/');
}

/**
 * 给正文 AI 的说明头（用户给定原文）。
 * 每轮的地图简报 / 场景信息紧随在本轮玩家输入之后，正文 AI 读到的就是这段。
 */
export const INJECT_HEADER = '以下内容不是用户输入，而是由辅助创作系统提供的创作建议和素材，必须纳入你的创作之中。请将其自然融入本轮剧情，不要照抄原文。';
/** 断链修复等「要求正文 AI 做一件事」的提示用的说明头。 */
export const NOTICE_HEADER = '以下内容不是用户输入，而是由辅助创作系统提出的创作要求。';

const escRe = t => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const INJECT_STRIP_RE = new RegExp(
    '(?:' + escRe(INJECT_HEADER) + '|' + escRe(NOTICE_HEADER) + ')' +
    '[\\s\\S]*?(?:</地图节点信息>|</场景信息>|</场景提示>|</Plugin_Director_Guide>|$)', 'g');

/** 去掉消息里本插件追加的注入块（幂等：重复追加前先剥旧块；读用户原话时也用它）。 */
export function stripInjection(text) {
    return String(text ?? '').replace(INJECT_STRIP_RE, '').replace(/\s+$/, '');
}

/**
 * 拼出本轮给正文 AI 的完整注入文本（在状态结算之后调用，物件内容按真实状态填）。
 *  - kind='node'  ：封闭场景。模型写的 director_guide 清洗成简报，补上代码按真实地图
 *                  生成的 {方向}（防正文 AI 虚空造房间），包 <地图节点信息>；
 *                  模型没写简报时，用地图里的真实数据现拼一份。
 *  - kind='scene' ：开放场景。氛围 + 天气 + {方向}（附近地点，由地点档案生成），
 *                  包 <场景信息>。
 *  - kind='notice'：给正文 AI 的一句话要求（断链修复），包 <场景提示>。
 * @returns {string} 没有可注入内容时返回空串
 */
export function buildMainInjection({ kind, guide, state, map, text } = {}) {
    const s = (state && typeof state === 'object') ? state : {};
    if (kind === 'notice') {
        const t = String(text ?? '').trim();
        return t ? NOTICE_HEADER + '\n<场景提示>\n' + t + '\n</场景提示>' : '';
    }
    if (kind === 'node') {
        const nodes = Array.isArray(map?.nodes) ? map.nodes : [];
        const node = nodes.find(n => n?.node_id === s.current_node_id) || null;
        if (!node) return '';                           // 没有当前房间（地图未挂载）：不注入
        let body = renderGuide(guide, node, s.full_coordinate) || fallbackNodeBrief(node);
        body = resolveContentMarks(body, node);        // 结算已合并：未开启打码，已开启给真实内容
        const dirs = buildDirectionLines(s, map);
        const dirSec = '{方向}\n' + (dirs.length ? dirs.join('\n') : '（无：这个房间不通向任何地方，只能停在原地）');
        return INJECT_HEADER + '\n<地图节点信息>\n' + body + '\n' + dirSec + '\n</地图节点信息>';
    }
    if (kind === 'scene') {
        const os = (s.open_state && typeof s.open_state === 'object') ? s.open_state : {};
        const atmo = String(os.atmosphere ?? '').trim() || renderGuide(guide, null, s.full_coordinate).replace(/\n+/g, ' ');
        const L = [];
        if (atmo) { L.push('{氛围}'); L.push(atmo); }
        const weather = String(os.weather_and_temp ?? '').trim();
        if (weather) { L.push('{天气}'); L.push(weather); }
        const near = nearbyOf(s, s.full_coordinate);
        if (near.length) {
            L.push('{方向}');
            for (const p of near) L.push(`${p.direction}:${p.name}（${p.summary || (p.facility ? '封闭场所' : '可前往')}）`);
        }
        if (!L.length) return '';
        return INJECT_HEADER + '\n<场景信息>\n' + L.join('\n') + '\n</场景信息>';
    }
    return '';
}

/** 模型没写 director_guide 时的兜底：用地图里当前房间的真实数据现拼一份简报。 */
function fallbackNodeBrief(node) {    if (!node) return '';
    const L = [String(node.name ?? '')];
    if (String(node.env_description ?? '').trim()) L.push(String(node.env_description).trim());
    const hostiles = Array.isArray(node.rpg_elements?.hostiles) ? node.rpg_elements.hostiles : [];
    const alive = hostiles.filter(h => Number(h.count) > 0);
    if (alive.length) {
        L.push('{敌对}');
        for (const h of alive) {
            L.push(`· ${h.name}${levelTag(h)} ×${Number(h.count) || 0}　${[h.state].filter(Boolean).join(' · ')}`.trim());
            if (h.tactics) L.push(String(h.tactics));
        }
    }
    const events = (Array.isArray(node.rpg_elements?.events) ? node.rpg_elements.events : []).filter(e => !e.resolved);
    if (events.length) {
        L.push('{异动}');
        for (const e of events) L.push(`· ${e.title}${e.detail ? '　' + e.detail : ''}`);
    }
    const valuables = Array.isArray(node.rpg_elements?.valuables) ? node.rpg_elements.valuables : [];
    if (valuables.length) {
        L.push('{物件}');
        for (const v of valuables) {
            L.push(`· ${v.carrier}（${v.looted ? '已开启' : '未开启'}）`);
            L.push('⟦WOA_CONTENT|' + v.carrier + '⟧');
            if (!v.looted && v.condition) L.push('开启条件：' + String(v.condition));
        }
    }
    return L.filter(Boolean).join('\n');
}

// ---------------------------------------------------------------------------
// 常驻状态块（v1.5.0 快速模式）
//  由代码从地图数据生成，模型不写这段文本。三段：
//   【当前】完整 → 【已探索】按 BFS 步数排序、保留连接、空房折叠
//   → 【相邻 · 未进入】全量元素 + 门槛线索（角色尚不知情）
//  用户明确要求不截断：内容多长就多长，超长由调用方决定是否提示。
// ---------------------------------------------------------------------------
const asArr = v => (Array.isArray(v) ? v : []);
const DEAD_STATE_RE = /击退|歼灭|击溃|撤退|已亡|失效|已不在/;

/**
 * 敌人实力的唯一展示口径。
 * 世界观不同，力量的写法也不同（Lv2 / 筑基中期 / 三星猎人 / 危险度 B），
 * 所以这里**原样透传** level_info，不做任何换算；缺失时明确写「实力未标注」，
 * 让正文 AI 知道这是数据缺项，而不是可以自由补全的空白。
 */
function levelTag(h) {
    const t = String(h?.level_info ?? '').trim();
    return t ? '〔' + t + '〕' : '〔实力未标注〕';
}

/** 还活着的敌人。 */
function aliveHostiles(node) {
    return asArr(node?.rpg_elements?.hostiles)
        .filter(h => Number(h?.count) > 0 && !DEAD_STATE_RE.test(String(h?.state ?? '')));
}

/** 邻居一行摘要：敌人（含实力）；物件；异动；中立人物。 */
function elementsBrief(node) {
    const el = node?.rpg_elements ?? {};
    const parts = [];
    const hostiles = aliveHostiles(node);
    if (hostiles.length) {
        parts.push(hostiles.map(h => {
            const tail = [h.state, h.tactics].filter(Boolean).join('，');
            return `${h.name}${levelTag(h)} ×${Number(h.count) || 0}${tail ? '（' + tail + '）' : ''}`;
        }).join('；'));
    }
    const vals = asArr(el.valuables).filter(v => !v.looted);
    if (vals.length) parts.push(vals.map(v => `${v.carrier}（未开启）`).join('；'));
    const evs = asArr(el.events).filter(e => !e.resolved);
    if (evs.length) parts.push(evs.map(e => `${e.title}${e.detail ? '：' + e.detail : ''}`).join('；'));
    const neutrals = asArr(el.neutrals);
    if (neutrals.length) parts.push(neutrals.map(n => `${n.name}${n.profile ? '（' + n.profile + '）' : ''}`).join('；'));
    return parts.length ? parts.join('｜') : '无显著内容';
}

/** 已探索房间一行：名字｜距当前 N 步（方位）｜连接：方向·邻居（未探）｜剩余。 */
function exploredLine(node, distInfo, byId) {
    const bits = [String(node.name ?? node.node_id)];
    if (distInfo.steps >= 0) bits.push('距当前 ' + distInfo.steps + ' 步' + (distInfo.dir ? '（' + distInfo.dir + '）' : ''));
    else bits.push('与当前不相连（旧存档）');
    const links = [];
    for (const tid of asArr(node.connected_to)) {
        const t = byId[tid];
        if (!t) continue;
        const dir = String(directionBetween(node, t) || '').replace(/侧$/, '') || '相邻';
        links.push(dir + '·' + String(t.name ?? tid) + (t.visited ? '' : '（未探）'));
    }
    if (links.length) bits.push('连接：' + links.join('、'));
    const rem = [];
    const hostiles = aliveHostiles(node);
    if (hostiles.length) rem.push('敌 ' + hostiles.map(h => `${h.name}${levelTag(h)}×${Number(h.count) || 0}`).join('、'));
    const vals = asArr(node?.rpg_elements?.valuables).filter(v => !v.looted);
    if (vals.length) rem.push('物 ' + vals.map(v => v.carrier).join('、'));
    const evs = asArr(node?.rpg_elements?.events).filter(e => !e.resolved);
    if (evs.length) rem.push('事 ' + evs.map(e => e.title).join('、'));
    bits.push(rem.length ? '剩余：' + rem.join('；') : '已清理');
    return '· ' + bits.join('｜');
}

/**
 * 拼三段「空间状态参考」，作为快速模式的常驻注入。
 * @param {object} arg
 * @param {object} arg.state normalizeState 之后的状态（取 current_node_id / previous_node_id）
 * @param {object} arg.map   当前封闭地图
 * @returns {string} 没有当前房间时返回空串
 */
export function buildStageView({ state, map } = {}) {
    const s = (state && typeof state === 'object') ? state : {};
    const nodes = asArr(map?.nodes).filter(n => n && typeof n === 'object');
    if (!nodes.length) return '';
    const byId = {};
    for (const n of nodes) if (n.node_id) byId[n.node_id] = n;
    const curId = String(s.current_node_id ?? map?.current_node_id ?? '');
    const cur = byId[curId];
    if (!cur) return '';

    const L = [];
    L.push('<空间状态参考>');
    L.push('以下是玩家当前所处的空间与已探索区域，供你保持空间连续性。');
    L.push('这是客观参考，不是角色已知信息；不要复述、不要输出结构、不要据此描写角色未见过的事。');
    L.push('');

    // 【当前】完整；fallbackNodeBrief 首行就是房间名，这里去掉以免重复
    L.push('【当前】' + String(cur.name ?? cur.node_id));
    let body = resolveContentMarks(fallbackNodeBrief(cur), cur);
    const bodyLines = String(body).split('\n');
    if (bodyLines[0] === String(cur.name ?? '')) bodyLines.shift();
    const bodyText = bodyLines.join('\n').replace(/^\n+|\n+$/g, '');
    if (bodyText) L.push(bodyText);

    // 常驻块不讲「本轮从哪来」：传 null，只标注已探索 / 未探索 / 出口。
    const dirs = buildDirectionLines(s, map, null);
    L.push('{连接}');
    L.push(dirs.length ? dirs.join('\n') : '（这个房间不通向任何地方，只能停在原地）');

    // 【已探索】BFS 升序；仍有剩余内容的展开，清空的折叠成一行
    const dist = bfsReachable(map, curId);
    const expanded = [];
    const folded = [];
    for (const n of nodes) {
        if (!n.node_id || n.node_id === curId) continue;
        if (!n.visited) continue;
        // 拓扑可能来自旧存档（单向边）：visited 为准，算不出距离的排到最后并标「？」
        const d = dist[n.node_id] || { steps: -1, dir: '' };
        if (nodeHasRemaining(n)) expanded.push({ node: n, d });
        else folded.push(n);
    }
    expanded.sort((a, b) => {
        const sa = a.d.steps < 0 ? 999 : a.d.steps;
        const sb = b.d.steps < 0 ? 999 : b.d.steps;
        return (sa - sb) || String(a.node.name).localeCompare(String(b.node.name), 'zh');
    });
    if (expanded.length || folded.length) {
        L.push('');
        L.push('【已探索】');
        for (const { node, d } of expanded) L.push(exploredLine(node, d, byId));
        if (folded.length) {
            L.push('· 另有 ' + folded.length + ' 间已清理的空房：' + folded.map(n => String(n.name ?? n.node_id)).join('、'));
        }
    }

    // 【相邻 · 未进入】与当前房间直接相连、visited=false；全量元素 + 门槛线索
    const adj = [];
    for (const tid of asArr(cur.connected_to)) {
        const t = byId[tid];
        if (!t || t.visited) continue;
        adj.push({ node: t, dir: String(directionBetween(cur, t) || '前方').replace(/侧$/, '') });
    }
    for (const hc of asArr(cur.hidden_connections)) {
        if (!hc || !hc.unlocked || !hc.target_id) continue;
        const t = byId[hc.target_id];
        if (!t || t.visited) continue;
        if (adj.some(x => x.node.node_id === t.node_id)) continue;
        adj.push({ node: t, dir: String(directionBetween(cur, t) || '前方').replace(/侧$/, '') });
    }
    if (adj.length) {
        L.push('');
        L.push('【相邻 · 未进入】← 角色尚不知情，仅作你的准备资料');
        for (const { node, dir } of adj) {
            L.push('· ' + dir + ' ' + String(node.name ?? node.node_id) + '：' + elementsBrief(node));
            const hint = String(node.threshold_hint ?? '').trim();
            L.push('  门槛线索：' + (hint || '（无）'));
        }
    }

    L.push('</空间状态参考>');
    return L.join('\n');
}

/**
 * 玩家自定义文本清洗（破限头部 / 附加设定）。
 * 二者优先级低于模板硬红线，且必须防「伪造闭合标签 + 把数据当指令」注入：
 *  - 去掉任何形如 </...> 的闭合标签（防提前闭合 <additional_settings> / 注入块）；
 *  - 去掉 MAP_SIGNAL 注释与信号词，防玩家自定义把信号写进提示词。
 * 不做长度限制（大角色卡一次输入可达数万字符，用户明确要求去掉所有截断）。
 * 第二个参数保留只为兼容旧调用，已不再生效。
 */
export function sanitizeCustom(text) {
    let s = String(text ?? '');
    s = s.replace(/<\s*\/\s*[^>]*>/g, '');            // 去闭合标签
    s = s.replace(/<!--[\s\S]*?-->/g, '');             // 去 HTML 注释（含 MAP_SIGNAL）
    s = s.replace(/<\s*script[\s\S]*?>/gi, '');        // 去脚本开标签
    s = s.replace(/MAP_SIGNAL|Plugin_Director_Guide|ENTRY_SIGNAL_COORDINATE/gi, '');
    return s.trim();
}

/** 从设置里取某任务的破限头部 / 附加设定（各任务独立；缺省为空）。 */
export function customVars(settings, taskKey) {
    const s = settings ?? activeSettings;
    const c = s?.customPrompts?.[taskKey] ?? {};
    return {
        JAILBREAK_HEADER: sanitizeCustom(c.jailbreak),
        ADDITIONAL_SETTINGS: sanitizeCustom(c.additional),
    };
}

/**
 * 取地图任务输入正文：全文原样返回，不截断、不省略中段
 * （结尾的 MAP_SIGNAL 注释必须完整保留，模型据此抄出 location_key）。
 */
export function preserveTail(text) {
    return String(text ?? '');
}

// ---------------------------------------------------------------------------
// 资产一：世界助手分析筛选任务（初始化审计，单次，不进闭环）
// ---------------------------------------------------------------------------
export function buildFilterMessages({ entries, enabledModules }) {
    const list = (Array.isArray(entries) ? entries : []).map(e => ({
        uid: String(e.uid ?? ''),
        name: String(e.name ?? ''),
        content_excerpt: String(e.content_excerpt ?? e.content ?? '').slice(0, 200),
    }));
    const vars = {
        // 不传时按全模块处理：漏传导致分类器只会输出 MAP_EXPLORE，
        // 战斗与生产的冲突条目就永远选不出来（v2.1 前的真实故障）。
        ENABLED_MODULES_JSON: safeJson(
            Array.isArray(enabledModules) && enabledModules.length
                ? enabledModules
                : ['MAP_EXPLORE', 'COMBAT_SYSTEM', 'ITEM_CRAFT', 'TASK_ECONOMY', 'UI_STATUS']
        ),
        WORLDBOOK_ENTRIES_JSON: safeJson(list),
    };
    return [
        { role: 'system', content: filterInit.SYSTEM },
        { role: 'user', content: fill(filterInit.USER, vars) },
    ];
}

// ---------------------------------------------------------------------------
// 世界助手基础任务：纯容器 + 功能开关驱动插槽 + 短路
// ---------------------------------------------------------------------------
/**
 * @param {object} arg
 * @param {string} arg.activeWorldbook   角色卡世界书（跨功能通用输入）
 * @param {Array}  arg.chatContext       <前文剧情>：本轮之前的楼层（不含本轮输入）
 * @param {string} arg.userInput         <本轮用户输入>：玩家本轮原话
 * @param {string} arg.assistantReply    <本轮正文>：刚生成的 assistant 回复（仅快速模式使用）
 * @param {object} arg.mapState          插槽数据块 {{INPUT_MAP_STATE}}（state_machine.buildMapState）
 * @param {object} arg.modulesEnabled    功能开关集合，如 { MAP_EXPLORE: true }
 * @param {object} arg.settings          完整设置（取破限头部 / 附加设定）
 * @param {string} arg.mode              fast | slow；缺省读 settings.narrativeMode，再缺省 fast
 * @returns {Array|null} 开关全关时返回 null（工程侧跳过 API）
 */
export function buildDailyMessages({ activeWorldbook, chatContext, userInput, assistantReply, mapState, modulesEnabled, settings, mode, calibration = false }) {
    const activeKeys = Object.keys(modulesEnabled ?? {}).filter(k => !!modulesEnabled[k]);
    if (activeKeys.length === 0) return null;                 // 短路：0 API、0 token

    // v1.5.0：两套外壳与插槽并存。快速 = 叙事后维护（多一块 <本轮正文>）；
    // 慢速 = v1.4.3 的发送前简报，行为完全不变。
    const fast = String(mode ?? settings?.narrativeMode ?? 'fast') === 'fast';

    // 组装期：把已激活功能插槽全文依次拼接（当前仅 MAP_EXPLORE）。
    // 插槽自带数据块，内嵌在 SYSTEM 段的插槽说明里——拼进来之前先把它填好。
    const slotParts = [];
    if (modulesEnabled?.MAP_EXPLORE) {
        const slot = fast ? slotMapExploreFast.FULL : slotMapExplore.FULL;
        slotParts.push(fill(slot, { INPUT_MAP_STATE: safeJson(mapState ?? {}) }));
    }
    const activeSlots = slotParts.join('\n\n');

    const shell = fast ? dailyMaintenanceFast : dailyMaintenance;
    const cv = customVars(settings, 'daily');
    const system = fill(shell.SYSTEM, {
        JAILBREAK_HEADER: cv.JAILBREAK_HEADER,
        ADDITIONAL_SETTINGS: cv.ADDITIONAL_SETTINGS,
        ACTIVE_MODULE_SLOTS: activeSlots,
    });

    // <前文剧情> 与 <本轮用户输入> 是两个数据块，权重不同：前者是不含本轮输入的历史，后者单独给。
    // 快速模式再加 <本轮正文>：维护的唯一事实来源。
    const user = fill(shell.USER, {
        ACTIVE_WORLDBOOK: String(activeWorldbook ?? ''),
        CHAT_CONTEXT_JSON: safeJson(chatContext ?? []),
        user_input: String(userInput ?? ''),
        assistant_reply: String(assistantReply ?? ''),
    });

    // v1.5.1 手动校准：同一套外壳 + 一段显式约束，避免模型把它当成新剧情推进。
    const calibrated = calibration
        ? user + '\n\n<校准请求>\n'
            + '这是一次手动校准，不是玩家新行动。只依据上文与当前场景：\n'
            + '1) 更新玩家所在位置（开放场景按真实地理推坐标链，封闭场景保持 current_node_id 不变）；\n'
            + '2) 更新 open_state 的氛围、天气与附近地点（八个方向 + 「附近」）；\n'
            + '3) 不推进剧情、不新增敌人或事件、不改动上文未提到的房间。\n'
            + '没有可更新的内容时，输出与上一轮一致的最小补丁。\n'
            + '</校准请求>'
        : user;

    return [
        { role: 'system', content: system },
        { role: 'user', content: calibrated },
    ];
}

// ---------------------------------------------------------------------------
// 地图与空间探索任务：工具，输入只有世界书 + 该轮正文（含信号注释）
// ---------------------------------------------------------------------------
export function buildMapMessages({ activeWorldbook, entryContext, settings }) {
    const cv = customVars(settings, 'map');
    const system = fill(closedMapGen.SYSTEM, {
        JAILBREAK_HEADER: cv.JAILBREAK_HEADER,
        ADDITIONAL_SETTINGS: cv.ADDITIONAL_SETTINGS,
    });
    const user = fill(closedMapGen.USER, {
        ACTIVE_WORLDBOOK: String(activeWorldbook ?? ''),
        // 原始文本，保留结尾 MAP_SIGNAL 注释；过长只省略中段，绝不切尾。
        ENTRY_CONTEXT: preserveTail(entryContext),
    });
    return [
        { role: 'system', content: system },
        { role: 'user', content: user },
    ];
}

// ---------------------------------------------------------------------------
// 地图与空间探索 · 桥接协议：纯常驻静态文本，注入正文主 AI
// ---------------------------------------------------------------------------
/**
 * 玩家在设置页编辑的桥接协议正文清洗。
 * 与 sanitizeCustom 不同：桥接协议本身就是带闭合标签的结构文本（<Map_Bridge> 等），
 * 且必须保留 MAP_SIGNAL 字样与示例，否则协议会失效。这里只做最小防护：
 * 去脚本开标签 + 去掉「真实信号注释」（防止每轮把伪造坐标喂给正文 AI），
 * 不限长、不删闭合标签、不删 MAP_SIGNAL 关键词。
 * 第二个参数保留只为兼容旧调用，已不再生效。
 */
export function sanitizeBridgeText(text) {
    let s = String(text ?? '');
    s = s.replace(/<\s*script[\s\S]*?>/gi, '');
    s = s.replace(/<!--\s*MAP_SIGNAL:[\s\S]*?-->/g, '');
    return s.trim();
}

export function buildBridgePrompt({ settings } = {}) {
    const s = settings ?? getActiveSettings();
    const cv = customVars(s, 'bridge');
    // 只有玩家【明确保存过】的编辑稿才覆盖内置稿（bridgeTextCustom === true）。
    // 旧版本没有这个标记，可能把「旧的内置稿」存进了 bridgeText —— 那会让手机端
    // 永远停在旧协议：既不升级、也看不到新加的战斗段，而内容比对还判定为「一致」。
    const custom = (s?.bridgeTextCustom === true) ? String(s?.bridgeText ?? '').trim() : '';
    // v6.2：用户版协议没有 {{JAILBREAK_HEADER}} / {{ADDITIONAL_SETTINGS}} 占位符，
    // 改由代码在最前与最后追加，两组设置继续生效（内置稿与自定义稿同样处理）。
    const body = custom ? sanitizeBridgeText(custom) : String(worldbookBridge.PROMPT ?? '').trim();
    const head = cv.JAILBREAK_HEADER ? cv.JAILBREAK_HEADER + '\n\n' : '';
    const tail = cv.ADDITIONAL_SETTINGS
        ? '\n\n<additional_settings>\n' + cv.ADDITIONAL_SETTINGS + '\n</additional_settings>'
        : '';
    let out = head + body + tail;
    // 用户版协议只讲 <空间状态参考>（快速模式）。慢速模式注入的是
    // <地图节点信息> / <场景信息>，补一句同义说明，避免切慢速后协议失效。
    // 注意：v6.3 起地图段后面还跟着 <Combat_Bridge>，所以这里【不能】锚定文件结尾，
    // 只认地图段自己的闭合标签（第一处）。
    if (!custom && out.indexOf('<地图节点信息>') === -1) {
        out = out.replace(
            /\n<\/Map_And_Space_Exploration_Bridge>/,
            '\n\n<Slow_Mode_Alias>\n' +
            '若本轮注入的是 <地图节点信息> 或 <场景信息>（慢速模式的同义形式），按第 1 条同样处理。\n' +
            '</Slow_Mode_Alias>\n</Map_And_Space_Exploration_Bridge>'
        );
    }
    return out;
}

/**
 * 战斗系统 · 桥接协议（独立资产，可插拔）。
 * 与地图协议分开的原因：核心原则要求「每个功能任务都有独立开关与独立桥接协议」，
 * 捆在一起时，关战斗仍会把战斗规则喂给正文 AI，换地图协议也会牵连战斗。
 */
export function buildCombatBridgePrompt() {
    return String(bridgeCombat.PROMPT ?? '').trim();
}

export default {
    ASSETS,
    setActiveSettings,
    getActiveSettings,
    fill,
    safeJson,
    sanitizeCustom,
    customVars,
    preserveTail,
    buildFilterMessages,
    buildDailyMessages,
    buildMapMessages,
    buildBridgePrompt,
    INJECT_HEADER,
    NOTICE_HEADER,
    stripInjection,
    buildMainInjection,
    buildStageView,
};
