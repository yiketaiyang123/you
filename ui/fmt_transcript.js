/**
 * ui/fmt_transcript.js — 「本轮收发全文」的可读化渲染（v1.5.2）
 * ============================================================================
 * 为什么需要它：收发全文是排查问题的唯一现场，但原始内容是「一坨 JSON 字符串」，
 * 手机上密密麻麻没法看。这里只做**呈现层**的整理，不改动任何内容：
 *
 *   · 请求 / 返回如果是 {role, content} 数组 → 按消息分块，角色配色；
 *   · 块内按已知标签切开（<背景设定> / <前文剧情> / <本轮用户输入> / <本轮正文> /
 *     <地图与地点数据> / <封闭地图完整数据> / <空间状态参考> / <WI_ENTRY> …），
 *     每段独立折叠；
 *   · 段内如果是 JSON，就美化缩进；<前文剧情> 的 JSON 数组按「谁说了什么」逐条列；
 *   · 实在认不出来 → 退回等宽原文，保证永远看得到完整内容。
 *
 * 安全：所有文本都经 esc() 转义后再拼 HTML；本模块不执行任何内容里的脚本。
 * 兼容：不用 :scope / CSS.escape / Array.at / structuredClone。
 */

function esc(x) {
    return String(x ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function bytes(n) {
    const v = Number(n) || 0;
    return v >= 1024 ? (v / 1024).toFixed(v >= 10240 ? 0 : 1) + ' KB' : v + ' B';
}

function tokensOf(s) {
    const t = String(s ?? '');
    if (!t) return 0;
    const zh = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
    return Math.ceil(zh + (t.length - zh) / 4);
}

const TAGS = [
    ['背景设定', '背景设定', true],
    ['前文剧情', '前文剧情', true],
    ['本轮用户输入', '本轮用户输入', false],
    ['本轮正文', '本轮正文', false],
    ['校准请求', '校准请求', false],
    ['附加设定', '附加设定', false],
    ['additional_settings', '附加设定', false],
    ['地图与地点数据', '地图与地点数据', true],
    ['封闭地图完整数据', '封闭地图完整数据', true],
    ['空间状态参考', '空间状态参考', false],
];

const BLOCK_RE = new RegExp(
    '<(' + TAGS.map(t => t[0]).join('|') + ')>([\\s\\S]*?)<\\/\\1>', 'g'
);
const WI_RE = /<WI_ENTRY\s+name="([^"]*)">([\s\S]*?)<\/WI_ENTRY>/g;

/** JSON 美化；解析失败返回 null。 */
function tryJson(text) {
    const t = String(text ?? '').trim();
    if (!t || (t[0] !== '{' && t[0] !== '[')) return null;
    try { return JSON.parse(t); } catch (_) { return null; }
}

function isMsgArray(v) {
    return Array.isArray(v) && v.length > 0 &&
        v.every(m => m && typeof m === 'object' && (m.role !== undefined || m.mes !== undefined || m.content !== undefined));
}

function roleOf(m) {
    const r = String(m?.role ?? '').toLowerCase();
    if (r === 'system') return ['SYSTEM', 'sys'];
    if (r === 'assistant') return [m?.name || 'AI', 'ai'];
    if (r === 'user') return [m?.name || '玩家', 'user'];
    if (m?.is_user) return ['玩家', 'user'];
    return [m?.name || '消息', 'plain'];
}

function msgText(m) {
    return String(m?.content ?? m?.mes ?? '');
}

/** 一条聊天楼层：说话人 + 正文 */
function renderTurn(m) {
    const [label, cls] = roleOf(m);
    return '<div class="wx-tx-turn ' + cls + '">' +
        '<div class="wx-tx-turn-h">' + esc(label) + '</div>' +
        '<div class="wx-tx-turn-b">' + esc(msgText(m)) + '</div></div>';
}

/** 美化 JSON（对象 / 数组），消息数组走楼层视图 */
function renderJson(v) {
    if (isMsgArray(v)) {
        return '<div class="wx-tx-turns">' + v.map(renderTurn).join('') + '</div>';
    }
    let pretty;
    try { pretty = JSON.stringify(v, null, 2); } catch (_) { pretty = String(v); }
    return '<pre class="wx-tx-code">' + esc(pretty) + '</pre>';
}

/** 一段标签内容：优先当 JSON，其次原文 */
function renderBody(inner) {
    const j = tryJson(inner);
    if (j !== null) return renderJson(j);
    return '<pre class="wx-tx-code">' + esc(String(inner ?? '').trim()) + '</pre>';
}

function section(title, inner, open) {
    const t = String(inner ?? '');
    const tone = tokensOf(t);
    // 段内还嵌着世界书条目时继续拆，别把 <WI_ENTRY> 当普通文本糊成一坨
    const body = /<WI_ENTRY\s/.test(t) ? renderContent(t, false) : renderBody(t);
    return '<details class="wx-tx-sec"' + (open ? ' open' : '') + '>' +
        '<summary><span class="wx-tx-st">' + esc(title) + '</span>' +
        '<span class="wx-tx-sm">' + bytes(t.length) + (tone ? ' · 约 ' + (tone >= 1000 ? (tone / 1000).toFixed(1) + 'K' : tone) + ' tokens' : '') + '</span>' +
        '</summary><div class="wx-tx-sb">' + body + '</div></details>';
}

/** 把一段消息正文切成「标签段 + 普通段」 */
function renderContent(content, defaultOpen) {
    const text = String(content ?? '');
    const parts = [];
    let last = 0;
    const pushPlain = (chunk) => {
        const t = String(chunk ?? '');
        if (!t.trim()) return;
        parts.push('<div class="wx-tx-plain">' + esc(t.trim()) + '</div>');
    };
    // WI_ENTRY 与普通标签统筹：先把 WI 段落当作 block
    const marks = [];
    let m;
    BLOCK_RE.lastIndex = 0;
    while ((m = BLOCK_RE.exec(text)) !== null) {
        const def = TAGS.filter(x => x[0] === m[1])[0] || [];
        marks.push({ start: m.index, end: BLOCK_RE.lastIndex, tag: m[1], title: def[1] || m[1], inner: m[2], open: defaultOpen && !def[2] });
    }
    WI_RE.lastIndex = 0;
    while ((m = WI_RE.exec(text)) !== null) {
        marks.push({ start: m.index, end: WI_RE.lastIndex, tag: 'WI_ENTRY', title: '世界书条目 · ' + m[1], inner: m[2], open: false });
    }
    marks.sort((a, b) => a.start - b.start);
    for (const mk of marks) {
        if (mk.start < last) continue;               // 重叠（嵌套标签）：保留外层
        pushPlain(text.slice(last, mk.start));
        parts.push(section(mk.title, mk.inner, mk.open));
        last = mk.end;
    }
    pushPlain(text.slice(last));
    return parts.length ? parts.join('') : '<div class="wx-tx-plain">' + esc(text.trim() || '（空）') + '</div>';
}

/**
 * 生成收发全文的可读化 HTML。
 * @param {string} raw 记录下来的原始文本（可能是 messages JSON，也可能是纯文本）
 * @returns {string} HTML
 */
export function buildTranscriptHtml(raw) {
    const text = String(raw ?? '');
    if (!text.trim()) return '<div class="wx-tx-empty">（暂无内容）</div>';

    const j = tryJson(text);
    if (isMsgArray(j)) {
        const total = text.length;
        const head = '<div class="wx-tx-sum"><span>' + j.length + ' 条消息</span>' +
            '<span>' + bytes(total) + '</span>' +
            '<span>约 ' + (tokensOf(text) >= 1000 ? (tokensOf(text) / 1000).toFixed(1) + 'K' : tokensOf(text)) + ' tokens</span>' +
            '<span class="wx-tx-tip">点标题折叠 / 展开</span></div>';
        const body = j.map((msg, i) => {
            const [label, cls] = roleOf(msg);
            const bodyHtml = renderContent(msgText(msg), true);
            return '<details class="wx-tx-msg" open>' +
                '<summary><span class="wx-tx-role ' + cls + '">' + esc(label) + '</span>' +
                '<span class="wx-tx-meta">#' + (i + 1) + ' · ' + bytes(msgText(msg).length) + '</span></summary>' +
                '<div class="wx-tx-body">' + bodyHtml + '</div></details>';
        }).join('');
        return '<div class="wx-tx">' + head + body + '</div>';
    }

    // 返回体：可能是单个 JSON 对象，也可能是带标签的文本
    if (j !== null) {
        return '<div class="wx-tx"><div class="wx-tx-sum"><span>JSON 结果</span>' +
            '<span>' + bytes(text.length) + '</span><span class="wx-tx-tip">点标题折叠 / 展开</span></div>' +
            section('返回 JSON', JSON.stringify(j, null, 2), true) + '</div>';
    }
    return '<div class="wx-tx"><div class="wx-tx-sum"><span>纯文本</span>' +
        '<span>' + bytes(text.length) + '</span><span class="wx-tx-tip">点标题折叠 / 展开</span></div>' +
        renderContent(text, true) + '</div>';
}

export default { buildTranscriptHtml };
