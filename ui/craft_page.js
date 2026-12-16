/**
 * ui/craft_page.js — 工坊页
 * ============================================================================
 * 视觉：与角色档案（.wv-root）/ 地图册（.at-atlas）同一套「暗金星盘」语言。
 *   深蓝黑底 + 金线描边 + Georgia 衬线标题 + 品质色（--qc）。
 *   新组件一律用 wf- 前缀，不要复用 v5 的 pc- / sk- / f- 短前缀。
 *
 * 设计参考：定稿归档_2026-12-13/04_UI原型/item_skill_card_v2.html 的「工坊」页。
 * （battle_v7.html 是战斗页原型，不是工坊页；两者不要混用。）
 * 数据与结算仍全部走 ctx.craft（precheck / make / recipes），UI 只负责：
 *   1) 收集制作参数；
 *   2) 把生产类技能放进生产技能栏（主动可蓄势，被动常驻）；
 *   3) 显示预检、上一次结果和配方。
 *
 * 生产技能不是「所有技能」：core/craft_link.listSkills() 会给出 production 标记，
 * 这里优先只列生产技能；卡面没有可识别的生产技能时如实留空并在页面上说明。
 */

const TYPES = ['成品', '半成品', '基础加工'];
const INDUSTRIES = ['锻造', '炼金', '烹饪', '裁缝'];
const QUALITIES = ['普通', '优良', '稀有', '史诗', '传说', '神话'];

/* 品质色与角色档案（ui/character_v2.js）保持一致 */
const Q_COLOR = {
    普通: '#9a9187', 优良: '#6e9e5a', 稀有: '#4a80b8',
    史诗: '#8c5fb0', 传说: '#c9852f', 神话: '#e3c46a', 唯一: '#e05a6a',
};
function qColor(q) { return Q_COLOR[String(q || '普通')] || Q_COLOR['普通']; }

/* 工艺图标：24 单位描边，和 ui/atlas.js 的路牌图标同一套画法 */
const IND_PATH = {
    锻造: '<path d="M3 9h13l3 3v2h-5l-1 4h4v3H5v-3h4l-1-4H3Z"/><path d="M13 3l7 7-2.5 2.5L10.5 5.5Z"/>',
    炼金: '<path d="M9 3h6M10 3v6L4.5 19.5A1 1 0 0 0 5.4 21h13.2a1 1 0 0 0 .9-1.5L14 9V3M7 15h10"/>',
    烹饪: '<path d="M4 11h16v4a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5ZM2 11h20M9 4q1.4 2 0 4M14 4q1.4 2 0 4"/>',
    裁缝: '<path d="M6 4l12 12M18 4 6 16"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/>',
};
function indIcon(name) {
    const body = IND_PATH[String(name || '')] || '<path d="M12 2l3 8 8 3-8 3-3 8-3-8-8-3 8-3Z"/>';
    return `<svg class="wf-ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
}
const ARROW_SVG = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h16M13 6l6 6-6 6"/></svg>';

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

function qualityOrder() {
    const q = tables().qualities;
    return Array.isArray(q) && q.length ? q : QUALITIES;
}
function qualityRank(q) {
    const i = qualityOrder().indexOf(String(q || ''));
    return i < 0 ? 0 : i;
}
/** 品质由材料推导：优先取“有至少两种不同材料”的最高品质档；没有成对材料时取最高材料品质。 */
function deriveQuality(mats) {
    const groups = {};
    const order = qualityOrder();
    (mats || []).forEach(m => {
        if (!m || !m.name) return;
        const it = bagItems().find(x => x.name === m.name);
        const q = it?.quality || form?.quality || '普通';
        if (!groups[q]) groups[q] = new Set();
        groups[q].add(m.name);
    });
    let paired = '';
    order.forEach(q => { if ((groups[q]?.size || 0) >= 2) paired = q; });
    if (paired) return paired;
    let highest = '';
    order.forEach(q => { if ((groups[q]?.size || 0) > 0) highest = q; });
    return highest || '普通';
}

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
        forms: t?.forms || {},
        exp: t?.exp || {},
    };
}
function defaultForm() {
    const t = tables();
    const industry = t.industries[0] || '锻造';
    const cats = Object.keys(t.forms[industry] || {});
    return {
        type: t.types.includes('成品') ? '成品' : (t.types[0] || '成品'),
        industry,
        quality: '普通',
        name: '',
        category: cats[0] || '',
        form: (cats[0] && t.forms[industry][cats[0]][0]) || '',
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
    form.quality = deriveQuality(form.mats);
}
function bagItems() {
    const s = snapshot();
    return Array.isArray(s?.bag) ? s.bag : [];
}
function skillList() {
    let list = [];
    try { list = ctx?.craft?.skills?.() || []; } catch (_) { list = []; }
    if (Array.isArray(list) && list.length) return list;
    // 测试宿主/旧接线没有 craft.skills 时，仍从快照技能里做一次保守识别。
    const s = snapshot();
    return (Array.isArray(s?.skills) ? s.skills : []).map(x => {
        const text = [x.name, x.type, x.tags, x.desc].flat().filter(Boolean).join(' ');
        return {
            name: x.name, type: x.type || '主动', passive: /被动|passive/i.test(String(x.type || '')),
            costText: x.costText || '无', quality: x.quality || '', affordable: true,
            production: /生产检定|生产DC|工匠|工坊|锻造|炼金|烹饪|裁缝/.test(text),
            bonus: { labels: [] },
        };
    });
}
/**
 * 工坊材料库只收「材料」且只收带当前行业标签的材料。
 * 标签可能在 tags、fields.用途/适用/行业 里；战斗/消耗/装备即使误放进背包也不进材料库。
 */
function materialText(it) {
    const parts = [];
    if (Array.isArray(it?.tags)) parts.push(it.tags.join(' '));
    else if (it?.tags != null) parts.push(String(it.tags));
    if (it?.type) parts.push(String(it.type));
    const f = it?.fields;
    if (f && typeof f === 'object') {
        Object.keys(f).forEach(k => {
            if (/用途|适用|行业|标签|材料|类型/.test(k)) {
                const v = f[k];
                if (v == null) return;
                parts.push(typeof v === 'object' ? JSON.stringify(v) : String(v));
            }
        });
    }
    return parts.join(' ');
}
function materialIndustries(it) {
    const text = materialText(it);
    return INDUSTRIES.filter(x => text.indexOf(x) >= 0);
}
function isMaterial(it) {
    return !!it && (it.slot === 'material' || /材料/.test(String(it.type || '')));
}
function materialItems() {
    return bagItems().filter(it => isMaterial(it) && materialIndustries(it).indexOf(form.industry) >= 0);
}
function productionState() {
    const all = skillList();
    // 绝不把战斗技能兜底塞进工坊。没有生产技能就如实空着，由页面提示原因。
    const list = all.filter(s => s.production === true);
    return { all, list, fallback: false };
}
function skillLabels(s) {
    const labels = Array.isArray(s?.bonus?.labels) ? s.bonus.labels.slice() : [];
    if (s?.bonus?.craft) labels.push('生产检定 +' + s.bonus.craft);
    if (s?.bonus?.dc) labels.push('生产DC -' + s.bonus.dc);
    return Array.from(new Set(labels)).slice(0, 3);
}

/* ---------------------------------------------------------------- 展示片段 */

function chipRow(field, values, current) {
    return values.map(v => `<button type="button" class="wf-chip ${current === v ? 'on' : ''}" data-craft-pick="${esc(field)}" data-v="${esc(v)}" aria-pressed="${current === v ? 'true' : 'false'}">${esc(v)}</button>`).join('');
}

function methodBar() {
    const t = tables();
    return `<div class="wf-methods">${t.industries.map(v =>
        `<button type="button" class="wf-method ${form.industry === v ? 'on' : ''}" data-craft-pick="industry" data-v="${esc(v)}" aria-pressed="${form.industry === v ? 'true' : 'false'}">${indIcon(v)}<span>${esc(v)}</span></button>`
    ).join('')}</div>`;
}

function identityText() {
    const hero = snapshot()?.hero || {};
    const raw = hero.identity ?? hero.profession ?? hero['身份'] ?? hero['职业'];
    if (Array.isArray(raw)) return raw.filter(Boolean).join(' · ');
    return String(raw || '').trim();
}

function productionBonus() {
    return skillList()
        .filter(s => s.production === true && s.passive)
        .reduce((a, s) => a + num(s.bonus?.craft), 0);
}

function profBar() {
    const id = identityText() || '未登记身份';
    const bonus = pre?.bonus?.craftMod != null ? pre.bonus.craftMod : productionBonus();
    const dc = pre?.bonus?.dcReduce != null
        ? pre.bonus.dcReduce
        : skillList().filter(s => s.production === true).reduce((a, s) => a + num(s.bonus?.dc), 0);
    const profs = (pre?.profession || []).map(x => `<span class="wf-tag">${esc(x.industry)}·${esc(x.rank)}</span>`).join('');
    return `<div class="wf-prof">
        <span class="wf-prof-k">身份</span><b>${esc(id)}</b>
        ${profs}
        <span class="wf-tag">生产检定 +${esc(num(bonus))}</span>
        ${dc > 0 ? `<span class="wf-tag">生产DC -${esc(num(dc))}</span>` : ''}
    </div>`;
}

function sceneLine() {
    const p = pre?.scene || snapshot()?.scene;
    if (!p) return '';
    const text = p.labels?.length ? p.labels.join('；') : '未识别到明确生产设备';
    return `<div class="wf-prof"><span class="wf-prof-k">场景</span><b>${esc(text)}</b>${p.advantage ? '<span class="wf-tag">优势</span>' : ''}</div>`;
}

function stagingHtml() {
    const slots = [];
    for (let i = 0; i < 4; i++) {
        const m = (form.mats || [])[i];
        if (m && m.name) {
            const it = bagItems().find(x => x.name === m.name);
            const q = it?.quality || form.quality || '普通';
            slots.push(`<button type="button" class="wf-slot has" style="--qc:${qColor(q)}" data-craft-act="unslot" data-i="${i}" title="取回 ${esc(m.name)}">
                <span class="wf-slot-g">${esc(String(m.name).slice(0, 1))}</span>
                <small>${esc(m.name)}${m.count > 1 ? ' ×' + esc(num(m.count, 1)) : ''}</small>
                <i class="wf-slot-q">${esc(q)}</i>
            </button>`);
        } else {
            slots.push('<div class="wf-slot empty" aria-hidden="true"><span class="wf-slot-g">+</span><small>空位</small></div>');
        }
    }
    const outName = form.name || form.form || '投入材料';
    const oq = form.quality || '普通';
    const outMeta = form.name ? (form.form || form.type || '成品') : (form.type || '成品');
    return `<div class="wf-stage">
        <div class="wf-slots">${slots.join('')}</div>
        <div class="wf-arrow" aria-hidden="true">${ARROW_SVG}</div>
        <div class="wf-output" style="--qc:${qColor(oq)}">
            <span class="wf-output-g">${esc(String(outName).slice(0, 1))}</span>
            <b>${esc(outName)}</b>
            <small>${esc(oq)} · ${esc(outMeta)}</small>
        </div>
    </div>`;
}

function skillBar(s) {
    const active = !s.passive;
    const selected = active && form.skills.indexOf(s.name) >= 0;
    const labels = skillLabels(s);
    return active
        ? `<button type="button" class="wf-skill ${selected ? 'on' : ''} ${s.affordable === false ? 'short' : ''}" data-craft-skill="${esc(s.name)}" aria-pressed="${selected ? 'true' : 'false'}" style="--qc:${qColor(s.quality)}">
            <span class="wf-skill-ico">${esc(String(s.name || '?').slice(0, 1))}</span>
            <span class="wf-skill-main"><b>${esc(s.name)}</b><small>${esc(s.type || '主动')} · ${esc(s.costText || '无')}${labels.length ? ' · ' + esc(labels.join(' · ')) : ''}</small></span>
            <span class="wf-skill-state">${selected ? '已蓄势' : '点击使用'}</span>
        </button>`
        : `<div class="wf-passive"><b>被动 · ${esc(s.name)}</b><span>${esc(labels.length ? labels.join(' · ') : '常驻生效')}</span></div>`;
}

function skillSection() {
    const st = productionState();
    const active = st.list.filter(s => !s.passive);
    const passive = st.list.filter(s => s.passive);
    if (!active.length && !passive.length) {
        return `<section class="wf-sec"><div class="wf-sh"><b>生产技能</b><span>主动点击蓄势 · 被动常驻</span></div>
            <div class="wf-empty">技能栏里没有生产类技能。战斗技能不会放进工坊；生产技能必须同时带 [生产] 和 [锻造/炼金/烹饪/裁缝] 标签。</div></section>`;
    }
    return `<section class="wf-sec">
        <div class="wf-sh"><b>生产技能</b><span>主动点击蓄势 · 被动常驻</span></div>
        ${active.length ? `<div class="wf-skillbars">${active.map(skillBar).join('')}</div>` : ''}
        ${passive.length ? `<div class="wf-passive-list">${passive.map(skillBar).join('')}</div>` : ''}
    </section>`;
}

function materialShelf() {
    const list = materialItems();
    const hint = `材料需要有「${form.industry}」标签；只列背包里的材料，不列装备/消耗品。`;
    if (!list.length) {
        return `<section class="wf-sec"><div class="wf-sh"><b>材料库</b><span>仅 ${esc(form.industry)}</span></div><div class="wf-empty">没有带「${esc(form.industry)}」标签的材料。${esc(hint)}</div></section>`;
    }
    return `<section class="wf-sec">
        <div class="wf-sh"><b>材料库</b><span>${list.length} 种可用 · 仅${esc(form.industry)}</span></div>
        <div class="wf-mats">${list.map(it => {
            const inds = materialIndustries(it).join(' / ');
            const q = it.quality || '普通';
            return `<div class="wf-mat" style="--qc:${qColor(q)}">
                <span class="wf-mat-ico">${esc(String(it.name || '?').slice(0, 1))}</span>
                <span class="wf-mat-main"><b>${esc(it.name)}</b><small>${esc(q)} · ${esc(it.type || '材料')} · 适用于 ${esc(inds || form.industry)}</small></span>
                <span class="wf-mat-count">×${esc(num(it.count, 1))}</span>
                <button type="button" class="wf-mat-add" data-craft-act="addmat" data-name="${esc(it.name)}" title="投入${esc(it.name)}" aria-label="投入${esc(it.name)}">+</button>
            </div>`;
        }).join('')}</div>
        <p class="wf-hint">切换工艺时，不适用于新工艺的材料会自动从投料台移除。</p>
    </section>`;
}

function categoryRow() {
    const t = tables();
    const cats = Object.keys(t.forms[form.industry] || {});
    if (!cats.length) return '';
    const forms = t.forms[form.industry][form.category] || [];
    return `<div class="wf-row"><span>产物</span>
        <select class="wf-input" data-craft-category aria-label="产物大类">${cats.map(x => `<option value="${esc(x)}"${x === form.category ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
        <select class="wf-input" data-craft-form aria-label="具体形态">${forms.map(x => `<option value="${esc(x)}"${x === form.form ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
    </div>`;
}

function preHtml() {
    if (!pre) return '<div class="wf-pre hint">先选材料和参数，再点「预检」。</div>';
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
    const r = p.resources || {};
    const ok = p.ok && r.ok !== false;
    const resourceNote = `制作 HP ${num(r.base?.hp)} / MP ${num(r.base?.mp)} / SP ${num(r.base?.sp)}`
        + `；技能 MP ${num(r.skill?.mp)} / SP ${num(r.skill?.sp)}`;
    return `<div class="wf-pre ${ok ? 'ok' : 'bad'}">
        <div class="wf-pre-hd"><b>${ok ? (p.downgraded ? '可制作 · 品质降级' : '可开工') : '需要处理'}</b>
            <i class="wf-rate"><b style="width:${rate}%"></b></i><em>${rate}% 成功</em></div>
        <div class="wf-kv"><span>固定值</span><b>${esc(fixed)}</b><em>${esc(parts || '核心属性 + 检定 + 生产加成')}</em></div>
        <div class="wf-kv"><span>目标 DC</span><b>${esc(dc)}</b><em>${esc((p.dc?.parts || []).map(x => x.label + ' ' + x.value).join(' · '))}</em></div>
        <div class="wf-kv"><span>产出</span><b>${esc(p.outputQuality || form.quality || '')}</b><em>${esc(p.downgraded ? '两种不同材料不足，按品质降级结算' : '按投入品质结算')} · ${esc(p.time?.text || '时间待估')}</em></div>
        <div class="wf-kv"><span>资源</span><b>HP ${esc(num(r.need?.hp))} · MP ${esc(num(r.need?.mp))} · SP ${esc(num(r.need?.sp))}</b><em>有 HP ${esc(num(r.have?.hp))} / MP ${esc(num(r.have?.mp))} / SP ${esc(num(r.have?.sp))} · ${esc(r.ok ? '充足' : '不足')}</em></div>
        <div class="wf-hint">${esc(resourceNote)}</div>
        ${lacks.length ? `<div class="wf-warn">${esc(lacks.join('；'))}</div>` : ''}
    </div>`;
}

function resultHtml() {
    if (!lastRes) return '';
    const r = lastRes;
    const ok = r.ok !== false && !!r.grade && r.grade !== '失败' && r.grade !== '大失败';
    const title = r.grade || (ok ? '完成' : '未完成');
    return `<div class="wf-result ${ok ? 'ok' : 'bad'}">
        <div class="wf-result-h"><b>${esc(title)}</b><span>${r.queued ? '已写入制作结果' : '未写入队列'}</span></div>
        <p>${esc(r.summary || r.reason || (r.output && r.output.name) || '没有结果说明')}</p>
        ${r.output?.name ? `<div class="wf-result-out">${esc(r.output.quality || '')} · ${esc(r.output.name)}</div>` : ''}
        <div class="wf-result-facts">${esc([
            '材料：' + ((r.consume || []).map(x => x.name + '×' + x.count).join('、') || '无'),
            '经验：' + (r.exp > 0 ? '+' + r.exp + ' EXP' : '0 EXP'),
            '时间：' + (r.time?.text || '未记录'),
        ].join(' · '))}</div>
    </div>`;
}

function recipeList() {
    let list = [];
    try { list = ctx?.craft?.recipes?.() || []; } catch (_) { list = []; }
    if (!Array.isArray(list)) list = Object.keys(list || {}).map(k => Object.assign({ key: k }, list[k]));
    if (!list.length) return '<div class="wf-empty">还没有配方。第一次成功后会自动记下这一次的材料组合。</div>';
    return `<div class="wf-recipes">${list.slice(0, 12).map(r => {
        const key = String(r.key || '');
        const specs = r.spec || {};
        const mats = (r.materials || specs.materials || []).map(m => m.name + '×' + (m.count || 1)).join('、');
        const q = r.quality || specs.quality || '普通';
        return `<div class="wf-recipe" style="--qc:${qColor(q)}">
            <div class="wf-recipe-main"><b>${esc(r.name || specs.name || '未命名')}</b><span>${esc([r.type || specs.type, r.industry || specs.industry, q].filter(Boolean).join(' · '))}</span><small>${esc(mats || '（无材料记录）')}</small></div>
            <div class="wf-recipe-acts">
                <button type="button" class="wf-mini" data-craft-act="recipe" data-key="${esc(key)}">回填</button>
                <button type="button" class="wf-mini" data-craft-act="droprecipe" data-key="${esc(key)}" title="删除配方" aria-label="删除配方">×</button>
            </div>
        </div>`;
    }).join('')}</div>`;
}

function html() {
    ensureScope();
    const t = tables();
    const s = snapshot();
    const hasMats = materialItems().length > 0;
    const pick = (field) => chipRow(field, field === 'type' ? t.types : [], form[field]);
    const q = form.quality || '普通';
    let recipes = [];
    try { recipes = ctx?.craft?.recipes?.() || []; } catch (_) { recipes = []; }
    const recipeCount = Array.isArray(recipes) ? recipes.length : Object.keys(recipes || {}).length;
    return `<div class="wf-root">
        <header class="wf-hero">
            <div class="wf-title"><small>生产制作</small><h2>工坊</h2></div>
            ${methodBar()}
            ${profBar()}
            ${sceneLine()}
        </header>

        <section class="wf-sec">
            <div class="wf-sh"><b>投料台</b><span>最多 4 份 · 点材料库的「+」投入</span></div>
            ${stagingHtml()}
            <p class="wf-hint">投入材料开始 · 结果未知${pre ? ' · 预检已更新' : ''}</p>
        </section>

        <section class="wf-sec">
            <div class="wf-sh"><b>产物设定</b><span>品质由材料推导</span></div>
            ${categoryRow()}
            <div class="wf-row"><span>产出</span><div class="wf-chips">${pick('type')}</div></div>
            <div class="wf-quality" style="--qc:${qColor(q)}">目标品质 <b>${esc(q)}</b><small>至少两种不同名称的同品质材料才不会降级</small></div>
            <input class="wf-input" data-craft-name value="${esc(form.name || '')}" placeholder="产出名称（留空自动命名）" aria-label="产出名称">
        </section>

        ${s ? '' : '<div class="wf-empty">未检测到 MVU 变量，工坊暂时不可用。</div>'}
        ${skillSection()}
        ${materialShelf()}
        ${hasMats ? '' : '<p class="wf-hint">材料库为空：只收背包里带当前工艺标签的材料。</p>'}

        <div class="wf-note">
            <div>材料在开始制作时消耗；失败也扣材料，失败不记配方。</div>
            <div>主动技能点击蓄势，每次制作消耗一次；被动常驻。</div>
        </div>

        <div class="wf-actions">
            <button type="button" class="wf-btn" data-craft-act="precheck">预检</button>
            <button type="button" class="wf-btn primary" data-craft-act="make" ${busy ? 'disabled' : ''}>${busy ? '结算中…' : '开始制作'}</button>
        </div>

        ${preHtml()}
        ${resultHtml()}

        <section class="wf-sec">
            <div class="wf-sh"><b>配方</b><span>${esc(String(recipeCount))} 条</span></div>
            ${recipeList()}
        </section>
    </div>`;
}

function materialTraits(it) {
    const raw = it?.traits ?? it?.['特性'] ?? it?.fields?.['特性'] ?? it?.fields?.['材料特性'] ?? it?.tags;
    const arr = Array.isArray(raw) ? raw : (raw == null ? [] : [raw]);
    return arr.map(x => String(x || '').trim()).filter(x => x && !/^(锻造|炼金|烹饪|裁缝|材料)$/.test(x)).slice(0, 6);
}

function collectSpec() {
    form.quality = deriveQuality(form.mats);
    const mats = (form.mats || []).map(m => {
        const it = bagItems().find(x => x.name === m.name);
        return {
            name: String(m.name || '').trim(),
            quality: (it && it.quality) || form.quality || '普通',
            count: Math.max(1, Math.round(Number(m.count) || 1)),
            traits: materialTraits(it),
        };
    }).filter(m => m.name);
    return {
        type: form.type,
        industry: form.industry,
        quality: form.quality,
        name: String(form.name || '').trim() || form.form || ('无名' + (form.industry ? form.industry + '产物' : '物品')),
        materials: mats,
        formCategory: form.category || '',
        form: form.form || '',
    };
}

function addMaterial(name) {
    if (!name) return;
    const named = (form.mats || []).filter(m => m.name);
    if (named.length >= 4) { toast('投料台最多 4 份材料', 'warn'); return; }
    // 原型是「点一次 + 投一份」：同一材料点两次就是两份独立投入，
    // 不再把一个看不见的 count 越点越大。这样不会出现「只点了一次却提示需要 5 份」。
    const empty = (form.mats || []).find(m => !m.name);
    if (empty) { empty.name = name; empty.count = 1; return; }
    form.mats.push({ name, count: 1 });
}

function clearIncompatibleMaterials(nextIndustry) {
    const all = bagItems();
    let removed = 0;
    form.mats = (form.mats || []).map(m => {
        if (!m.name) return m;
        const it = all.find(x => x.name === m.name);
        if (it && materialIndustries(it).indexOf(nextIndustry) >= 0) return m;
        removed++;
        return { name: '', count: 1 };
    });
    // 折叠空位，保留一个空槽
    const named = form.mats.filter(m => m.name);
    form.mats = named.concat(named.length < 4 ? [{ name: '', count: 1 }] : []).slice(0, 4);
    if (!form.mats.length) form.mats = [{ name: '', count: 1 }];
    if (removed) toast('有 ' + removed + ' 份材料不适用于' + nextIndustry + '，已移出投料台', 'warn');
}

function doPrecheck() {
    if (!ctx?.craft?.precheck) { toast('生产系统未启用', 'err'); return; }
    try {
        const spec = collectSpec();
        if (!spec.materials.length) { toast('先投材料', 'warn'); return; }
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
    if (!spec.materials.length) { toast('先投材料', 'warn'); return; }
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
        host.innerHTML = '<div class="wf-empty">工坊渲染失败：' + esc(String(e?.message || e)) + '</div>';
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
            if (field === 'industry' && v !== form.industry) {
                clearIncompatibleMaterials(v);
                form.category = '';
                form.form = '';
                const cat = Object.keys(tables().forms[v] || {})[0] || '';
                form.category = cat;
                form.form = (cat && tables().forms[v][cat][0]) || '';
            }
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
    if (act === 'addmat') { addMaterial(btn.getAttribute('data-name')); pre = null; lastRes = null; paint(); return; }
    if (act === 'unslot' || act === 'delmat') {
        const i = Number(btn.getAttribute('data-i'));
        if (form.mats[i]) form.mats[i] = { name: '', count: 1 };
        form.mats = form.mats.filter(m => m.name).concat(form.mats.filter(m => m.name).length < 4 ? [{ name: '', count: 1 }] : []).slice(0, 4);
        if (!form.mats.length) form.mats = [{ name: '', count: 1 }];
        pre = null; lastRes = null; paint(); return;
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
            category: spec.formCategory || spec.category || '',
            form: spec.form || '',
            mats: (spec.materials || r.materials || []).map(m => ({ name: m.name, count: m.count || 1 })),
            skills: [],
        };
        if (!form.category && form.industry) {
            const cats = Object.keys(tables().forms[form.industry] || {});
            form.category = cats[0] || '';
            form.form = (form.category && tables().forms[form.industry][form.category][0]) || form.form;
        }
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
    const cat = t.getAttribute('data-craft-category');
    if (cat != null) {
        form.category = cat;
        form.form = (tables().forms[form.industry]?.[cat] || [])[0] || '';
        pre = null; lastRes = null; paint(); return;
    }
    const formName = t.getAttribute('data-craft-form');
    if (formName != null) {
        form.form = formName;
        pre = null; lastRes = null; paint(); return;
    }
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
