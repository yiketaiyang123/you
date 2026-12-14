/**
 * ui/craft_page.js — 工坊页
 * ============================================================================
 * 设计参考：.tmp/proto_v3.html 的「工坊」页。
 * 数据与结算仍全部走 ctx.craft（precheck / make / recipes），UI 只负责：
 *   1) 收集制作参数；
 *   2) 把生产类技能放进生产技能栏（主动可蓄势，被动常驻）；
 *   3) 显示预检、上一次结果和配方。
 *
 * 生产技能不是「所有技能」：core/craft_link.listSkills() 会给出 production 标记，
 * 这里优先只列生产技能；卡面没有可识别的生产技能时才退回全部技能，并在页面上说明。
 */

const TYPES = ['成品', '半成品', '基础加工'];
const INDUSTRIES = ['锻造', '炼金', '烹饪', '裁缝'];
const QUALITIES = ['普通', '优良', '稀有', '史诗', '传说', '神话'];

let ctx = null;
let host = null;
let bound = false;
let busy = false;
let form = null;
let pre = null;
let lastRes = null;
let scopeKey = '';

function esc(x) { return ctx?.esc?.(x) ?? String(x ?? ''); }
function toast(m, t) { try { ctx?.toast?.(m, t); } catch (_) { /* noop */ } }
function num(v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); }

function snapshot() {
    try { return ctx?.items?.snapshot?.() || null; } catch (_) { return null; }
}
function tables() {
    let t = null;
    try { t = ctx?.craft?.tables?.() || null; } catch (_) { t = null; }
    return {
        types: Object.values(t?.types || {}).filter(Boolean).length ? Object.values(t.types) : TYPES,
        industries: Object.keys(t?.industry || {}).length ? Object.keys(t.industry) : INDUSTRIES,
        qualities: Array.isArray(t?.qualities) && t.qualities.length ? t.qualities : QUALITIES,
    };
}
function defaultForm() {
    const t = tables();
    return {
        type: t.types.includes('成品') ? '成品' : (t.types[0] || '成品'),
        industry: t.industries[0] || '锻造',
        quality: '普通',
        name: '',
        mats: [{ name: '', count: 1 }],
        skills: [],
    };
}
function currentScope() {
    try {
        const c = ctx?.getCtx?.() || {};
        return String(c.chatId || c.chat_id || c.scope || ctx?.scope || '');
    } catch (_) { return String(ctx?.scope || ''); }
}
function ensureScope() {
    const next = currentScope();
    if (next && next !== scopeKey) {
        scopeKey = next;
        form = defaultForm();
        pre = null;
        lastRes = null;
    }
    if (!form) form = defaultForm();
}
function bagItems() {
    const s = snapshot();
    return Array.isArray(s?.bag) ? s.bag : [];
}
function skillList() {
    let list = [];
    try { list = ctx?.craft?.skills?.() || []; } catch (_) { list = []; }
    if (Array.isArray(list) && list.length) return list;
    // 旧数据/测试宿主没有 craft.skills 时，至少让角色页的技能能进生产技能栏。
    const s = snapshot();
    return (Array.isArray(s?.skills) ? s.skills : []).map(x => ({
        name: x.name, type: x.type || '主动', passive: /被动|passive/i.test(String(x.type || '')),
        costText: x.costText || '无', quality: x.quality || '', affordable: true, production: false,
        bonus: { labels: [] },
    }));
}
function productionState() {
    const all = skillList();
    const prod = all.filter(s => s.production === true);
    return { all, list: prod.length ? prod : all, fallback: !prod.length && all.length > 0 };
}
function skillLabels(s) {
    const labels = Array.isArray(s?.bonus?.labels) ? s.bonus.labels.slice() : [];
    if (s?.bonus?.craft) labels.push('生产检定 +' + s.bonus.craft);
    if (s?.bonus?.dc) labels.push('生产DC -' + s.bonus.dc);
    return Array.from(new Set(labels)).slice(0, 3);
}

function chipRow(field, values, current) {
    return values.map(v => `<button type="button" class="wx-chip ${current === v ? 'on' : ''}" data-craft-pick="${esc(field)}" data-v="${esc(v)}" aria-pressed="${current === v ? 'true' : 'false'}">${esc(v)}</button>`).join('');
}

function skillHtml(s) {
    const active = !s.passive;
    const selected = active && form.skills.indexOf(s.name) >= 0;
    const labels = skillLabels(s);
    const meta = active ? (selected ? '已蓄势 · ' : '') + (s.type || '主动') + ' · ' + (s.costText || '无') : '被动 · 常驻';
    const cls = 'wx-craft-skill' + (selected ? ' on' : '') + (active ? '' : ' passive') + (s.affordable === false ? ' short' : '');
    const attrs = active
        ? `type="button" data-craft-skill="${esc(s.name)}" aria-pressed="${selected ? 'true' : 'false'}"`
        : 'aria-disabled="true"';
    const tag = active ? 'button' : 'div';
    return `<${tag} class="${cls}" ${attrs}>
        <span class="craft-sk-name">${esc(s.name)}</span>
        <span class="craft-sk-meta">${esc(meta)}${s.quality ? ' · ' + esc(s.quality) : ''}</span>
        ${labels.length ? `<span class="craft-sk-bonus">${esc(labels.join(' · '))}</span>` : ''}
    </${tag}>`;
}

function skillSection() {
    const st = productionState();
    const active = st.list.filter(s => !s.passive);
    const passive = st.list.filter(s => s.passive);
    const empty = !active.length && !passive.length;
    return `<div class="craft-sec">
        <div class="craft-sec-h"><b>生产技能</b><span>主动点击蓄势 · 被动常驻</span></div>
        ${st.fallback ? '<p class="wx-hintline">没有识别到明确的生产类技能，先列出全部已学技能；卡面写上「生产检定」或行业名后会自动归类。</p>' : ''}
        ${empty ? '<div class="wx-char-empty">还没有生产技能。角色卡技能栏里写「生产检定」或行业名后，会出现在这里。</div>' : ''}
        ${active.length ? `<div class="craft-skills">${active.map(skillHtml).join('')}</div>` : ''}
        ${passive.length ? `<div class="craft-sec-sub">被动常驻</div><div class="craft-skills">${passive.map(skillHtml).join('')}</div>` : ''}
    </div>`;
}

function materialRow(m, i) {
    const bag = bagItems();
    const options = ['<option value="">— 选材料 —</option>'].concat(bag.map(it => {
        const q = it.quality ? '（' + it.quality + '）' : '';
        const n = num(it.count, 1) > 1 ? ' ×' + num(it.count, 1) : '';
        return `<option value="${esc(it.name)}"${m.name === it.name ? ' selected' : ''}>${esc(it.name + q + n)}</option>`;
    })).join('');
    return `<div class="wx-matrow">
        <select data-craft-mat="${i}" aria-label="材料 ${i + 1}">${options}</select>
        <input type="number" min="1" step="1" value="${esc(m.count || 1)}" data-craft-matcount="${i}" aria-label="数量 ${i + 1}">
        <button type="button" class="wx-mini" data-craft-act="delmat" data-i="${i}" title="移除材料">×</button>
    </div>`;
}

function preHtml() {
    if (!pre) return '<div class="craft-pre hint">先选材料和参数，再点「预检」。</div>';
    const p = pre;
    const fixed = num(p.bonus?.fixed);
    const dc = num(p.needDC || p.dc?.total);
    const need = dc - fixed;
    const rate = need <= 1 ? 100 : (need > 20 ? 0 : Math.round((21 - need) / 20 * 100));
    const lacks = [];
    if (p.reachable === false) lacks.push('满骰也够不到 DC：缺的是生产加成，不是这张卡做不了');
    (p.missing || []).forEach(x => lacks.push('缺材料：' + x.name + ' ×' + x.need));
    (p.short || []).forEach(x => lacks.push('材料不足：' + x.name + ' 需要 ' + x.need + '，有 ' + x.have));
    (p.lowQuality || []).forEach(x => lacks.push('品质不足：' + x.name + ' 需要 ' + x.need + '，有 ' + x.have));
    if (p.resources?.lack?.length) lacks.push('资源不足：' + p.resources.lack.join(' / '));
    if (p.resources?.blocked?.length) lacks.push('技能被拦下：' + p.resources.blocked.map(b => b.name).join('、'));
    const parts = Array.isArray(p.bonus?.parts) ? p.bonus.parts.map(x => x.label + ' ' + x.value).join(' + ') : '';
    return `<div class="craft-pre">
        <div class="craft-pre-top"><b>${p.ok && p.resources?.ok !== false ? '可开工' : '需要处理'}</b><span>${rate}% 成功</span></div>
        <div class="craft-pre-line"><span>固定值</span><b>${esc(fixed)}</b><em>${esc(parts || '核心属性 + 检定 + 生产加成')}</em></div>
        <div class="craft-pre-line"><span>目标 DC</span><b>${esc(dc)}</b><em>${esc((p.dc?.parts || []).map(x => x.label + ' ' + x.value).join(' · '))}</em></div>
        <div class="craft-pre-line"><span>资源</span><b>HP ${esc(num(p.resources?.need?.hp))} · MP ${esc(num(p.resources?.need?.mp))} · SP ${esc(num(p.resources?.need?.sp))}</b><em>${esc(p.resources?.ok ? '充足' : '不足')}</em></div>
        ${lacks.length ? `<div class="wx-pre-warn">${esc(lacks.join('；'))}</div>` : ''}
    </div>`;
}

function resultHtml() {
    if (!lastRes) return '';
    const r = lastRes;
    const ok = r.ok !== false && !!r.grade && r.grade !== '失败' && r.grade !== '大失败';
    const title = r.grade || (ok ? '完成' : '未完成');
    return `<div class="craft-result ${ok ? 'ok' : 'bad'}">
        <div class="craft-result-h"><b>${esc(title)}</b><span>${r.queued ? '已写入制作结果' : '未写入队列'}</span></div>
        <p>${esc(r.summary || r.reason || (r.output && r.output.name) || '没有结果说明')}</p>
        ${r.output?.name ? `<div class="craft-result-out">${esc(r.output.quality || '')} · ${esc(r.output.name)}</div>` : ''}
    </div>`;
}

function recipeList() {
    let list = [];
    try { list = ctx?.craft?.recipes?.() || []; } catch (_) { list = []; }
    if (!Array.isArray(list)) list = Object.keys(list || {}).map(k => Object.assign({ key: k }, list[k]));
    if (!list.length) return '<div class="craft-pre hint">还没有配方。第一次成功后会自动记下这一次的材料组合。</div>';
    return `<div class="craft-recipes">${list.slice(0, 12).map(r => {
        const key = String(r.key || '');
        const specs = r.spec || {};
        const mats = (r.materials || specs.materials || []).map(m => m.name + '×' + (m.count || 1)).join('、');
        return `<div class="craft-recipe">
            <div class="craft-recipe-main"><b>${esc(r.name || specs.name || '未命名')}</b><span>${esc([r.type || specs.type, r.industry || specs.industry, r.quality || specs.quality].filter(Boolean).join(' · '))}</span><small>${esc(mats || '（无材料记录）')}</small></div>
            <div class="craft-recipe-acts">
                <button type="button" class="wx-mini" data-craft-act="recipe" data-key="${esc(key)}">回填</button>
                <button type="button" class="wx-mini" data-craft-act="droprecipe" data-key="${esc(key)}" title="删除配方">×</button>
            </div>
        </div>`;
    }).join('')}</div>`;
}

function html() {
    ensureScope();
    const t = tables();
    const s = snapshot();
    const bag = bagItems();
    const mats = (form.mats || []).map(materialRow).join('');
    const pick = (field) => chipRow(field, field === 'industry' ? t.industries : field === 'type' ? t.types : t.qualities, form[field]);
    return `<div class="wx-craft wv-craft">
        <div class="craft-head">
            <div><h3>工坊</h3><p>选工艺、投材料、看预检，再落锤。生产和战斗分开结算。</p></div>
            <span class="craft-badge">${esc((form.industry || '锻造') + ' · ' + (form.quality || '普通'))}</span>
        </div>
        ${s ? '' : '<div class="wx-char-empty">未检测到 MVU 变量，工坊暂时不可用。</div>'}
        <div class="wx-field"><label>工艺</label><div class="wx-chips">${pick('industry')}</div></div>
        <div class="wx-field"><label>类型</label><div class="wx-chips">${pick('type')}</div></div>
        <div class="wx-field"><label>品质</label><div class="wx-chips">${pick('quality')}</div></div>
        <div class="wx-field"><label>名称</label><input class="wx-input" data-craft-name value="${esc(form.name || '')}" placeholder="例如：霜铁长剑"></div>
        <div class="wx-field"><label>材料</label><div class="wx-mats">${mats || '<div class="wx-hintline">背包空着。</div>'}<button type="button" class="wx-mini add" data-craft-act="addmat">+ 加一种材料</button></div></div>
        ${bag.length ? '' : '<p class="wx-hintline">背包里没有可投入的材料。先去获取材料，或检查 MVU 背包字段。</p>'}
        ${skillSection()}
        <div class="craft-actions">
            <button type="button" class="wx-btn ghost" data-craft-act="precheck">预检</button>
            <button type="button" class="wx-btn primary" data-craft-act="make" ${busy ? 'disabled' : ''}>${busy ? '结算中…' : '开始制作'}</button>
        </div>
        ${preHtml()}
        ${resultHtml()}
        <div class="craft-sec"><div class="craft-sec-h"><b>配方</b><span>${esc(String((Array.isArray(ctx?.craft?.recipes?.()) ? ctx.craft.recipes().length : 0)))} 条</span></div>${recipeList()}</div>
    </div>`;
}

function collectSpec() {
    const mats = (form.mats || []).map(m => {
        const it = bagItems().find(x => x.name === m.name);
        return {
            name: String(m.name || '').trim(),
            quality: (it && it.quality) || form.quality || '普通',
            count: Math.max(1, Math.round(Number(m.count) || 1)),
        };
    }).filter(m => m.name);
    return {
        type: form.type,
        industry: form.industry,
        quality: form.quality,
        name: String(form.name || '').trim() || ('无名' + (form.industry ? form.industry + '产物' : '物品')),
        materials: mats,
    };
}

function doPrecheck() {
    if (!ctx?.craft?.precheck) { toast('生产系统未启用', 'err'); return; }
    try {
        const spec = collectSpec();
        if (!spec.materials.length) { toast('先选材料', 'warn'); return; }
        pre = ctx.craft.precheck(spec, { useSkills: form.skills.slice() });
        lastRes = null;
        paint();
    } catch (e) {
        toast('预检失败：' + String(e?.message || e), 'err');
    }
}

async function doMake() {
    if (busy || !ctx?.craft?.make) return;
    const spec = collectSpec();
    if (!spec.materials.length) { toast('先选材料', 'warn'); return; }
    busy = true;
    paint();
    try {
        const r = await ctx.craft.make({ spec, times: 1, useSkills: form.skills.slice() });
        lastRes = r || null;
        pre = (r && r.pre) || pre;
        if (r && r.ok === false) toast(r.reason === 'resources' ? '资源不足' : (r.reason || '制作未完成'), 'warn');
        else if (r && r.grade) toast('制作完成：' + r.grade, 'ok');
    } catch (e) {
        lastRes = { ok: false, reason: String(e?.message || e) };
        toast('制作失败：' + String(e?.message || e), 'err');
    } finally {
        busy = false;
        paint();
    }
}

function paint() {
    if (!host) return;
    try { host.innerHTML = html(); } catch (e) {
        host.innerHTML = '<div class="wx-char-empty">工坊渲染失败：' + esc(String(e?.message || e)) + '</div>';
    }
}

function onClick(e) {
    const t = e.target;
    if (!t?.closest) return;
    const pick = t.closest('[data-craft-pick]');
    if (pick) {
        const field = pick.getAttribute('data-craft-pick');
        const v = pick.getAttribute('data-v') || '';
        if (field === 'industry' || field === 'type' || field === 'quality') {
            form[field] = v;
            pre = null; lastRes = null; paint();
        }
        return;
    }
    const sk = t.closest('[data-craft-skill]');
    if (sk) {
        const name = sk.getAttribute('data-craft-skill');
        const i = form.skills.indexOf(name);
        if (i >= 0) form.skills.splice(i, 1); else form.skills.push(name);
        pre = null; lastRes = null; paint();
        return;
    }
    const btn = t.closest('[data-craft-act]');
    if (!btn) return;
    const act = btn.getAttribute('data-craft-act');
    if (act === 'addmat') { form.mats.push({ name: '', count: 1 }); pre = null; paint(); return; }
    if (act === 'delmat') {
        const i = Number(btn.getAttribute('data-i'));
        if (form.mats.length <= 1) form.mats = [{ name: '', count: 1 }];
        else form.mats.splice(i, 1);
        pre = null; paint(); return;
    }
    if (act === 'precheck') { doPrecheck(); return; }
    if (act === 'make') { doMake(); return; }
    if (act === 'recipe') {
        const key = btn.getAttribute('data-key');
        let r = null;
        try { r = ctx?.craft?.recipe?.(key); } catch (_) { r = null; }
        if (!r) { toast('读不到这条配方', 'err'); return; }
        const spec = r.spec || {};
        form = {
            type: spec.type || r.type || '成品',
            industry: spec.industry || r.industry || '锻造',
            quality: spec.quality || r.quality || '普通',
            name: spec.name || r.name || '',
            mats: (spec.materials || r.materials || []).map(m => ({ name: m.name, count: m.count || 1 })),
            skills: [],
        };
        if (!form.mats.length) form.mats = [{ name: '', count: 1 }];
        pre = null; lastRes = null; paint(); return;
    }
    if (act === 'droprecipe') {
        const key = btn.getAttribute('data-key');
        try { ctx?.craft?.drop?.(key); } catch (_) { /* noop */ }
        toast('已删除配方', 'ok');
        paint();
    }
}

function onChange(e) {
    const t = e.target;
    if (!t?.getAttribute) return;
    const mi = t.getAttribute('data-craft-mat');
    if (mi != null) {
        form.mats[Number(mi)].name = t.value;
        pre = null; lastRes = null; return;
    }
    const ci = t.getAttribute('data-craft-matcount');
    if (ci != null) {
        form.mats[Number(ci)].count = Math.max(1, Math.round(Number(t.value) || 1));
        pre = null; lastRes = null;
    }
}
function onInput(e) {
    const t = e.target;
    if (!t?.getAttribute) return;
    if (t.hasAttribute('data-craft-name')) form.name = t.value;
    const ci = t.getAttribute('data-craft-matcount');
    if (ci != null) form.mats[Number(ci)].count = Math.max(1, Math.round(Number(t.value) || 1));
}

function bind() {
    if (!host || bound) return;
    host.addEventListener('click', onClick);
    host.addEventListener('change', onChange);
    host.addEventListener('input', onInput);
    bound = true;
}
function unbind() {
    if (host && bound) {
        host.removeEventListener('click', onClick);
        host.removeEventListener('change', onChange);
        host.removeEventListener('input', onInput);
    }
    bound = false;
}

export function renderCraft(c, h) {
    if (ctx !== c || host !== h) { unbind(); ctx = c; host = h; }
    ensureScope();
    bind();
    paint();
}

export function refreshCraft(c) {
    if (c) ctx = c;
    ensureScope();
    paint();
}

export function showCraft() { paint(); }

export function teardownCraft() {
    unbind();
    ctx = null;
    host = null;
    form = null;
    pre = null;
    lastRes = null;
    scopeKey = '';
}

/** 给测试用：给定 ctx 直接产出 HTML。 */
export function renderToHTML(c) {
    const saved = { ctx, host, form, pre, lastRes, scopeKey };
    ctx = c; host = null; form = null; pre = null; lastRes = null; scopeKey = '';
    ensureScope();
    const out = html();
    ({ ctx, host, form, pre, lastRes, scopeKey } = saved);
    return out;
}

export default { renderCraft, refreshCraft, showCraft, teardownCraft, renderToHTML };
