import {itemGear} from './gear_detail.js';
/**
 * ui/character_page.js — 角色页（v1.8）
 * ============================================================================
 * 四个子页：
 *   装备    按槽位分组，一键卸下
 *   背包    品质/类型筛选 + 装备 / 使用
 *   生产台  选类型行业品质 → 配材料 → 勾主动技能 → 预检（DC/修正/成功率）→ 制作
 *   配方    已记录的配方，一键回填（同配方做出同一件）
 *
 * 写操作全部走 ctx.items.act() / ctx.craft.make()，与 API 同一条路：
 *   改 stat_data → replaceCurrentMvuData（卡自带状态栏立刻重渲染）→ 结果入注入队列。
 * UI 只做展示与参数收集，不算任何数值。
 *
 * 兼容：不用 :scope / :has / Array.at / structuredClone；动态文本一律 esc()；
 * 事件用 host 上的委托，重绘不会丢监听。
 */

let ctx = null;
let host = null;
let mvuDiag = null;           // 本次渲染时的 MVU 探测结果（空状态里展示）
let tab = 'equip';            // equip | bag | craft | recipes
let filter = 'all';           // 背包筛选
let busy = false;
let pre = null;               // 上次预检
let lastRes = null;           // 上次制作结果
let snapCache = null;

const TYPES = ['成品', '半成品', '基础加工'];
const INDUSTRY = ['锻造', '炼金', '烹饪', '裁缝'];
const QUALITY = ['普通', '优良', '稀有', '史诗', '传说', '神话'];
const SLOT_LABEL = { weapon: '武器', armor: '防具', trinket: '饰品', consumable: '消耗品', material: '材料', other: '其它', skill: '技能' };
const SLOT_ORDER = ['weapon', 'armor', 'trinket', 'consumable', 'material', 'other', ''];

let form = newForm();

function newForm() {
    return {
        type: '成品', industry: '锻造', quality: '普通', name: '',
        mats: [{ name: '', count: 1 }],
        skills: [],
    };
}

function esc(x) { return ctx?.esc?.(x) ?? String(x ?? ''); }
function toast(m, t) { ctx?.toast?.(m, t); }
function $(sel) { return host?.querySelector(sel) ?? null; }
function num(v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); }
function signed(n) { return (n >= 0 ? '+' : '') + n; }

function snapshot() {
    try {
        if (!ctx?.items?.snapshot) return null;
        return ctx.items.snapshot();
    } catch (e) { return null; }
}

/* ---------------------------------------------------------------- 展示片段 */

function qualityChip(q) {
    const name = String(q || '普通');
    return `<span class="wx-q" data-q="${esc(name)}">${esc(name)}</span>`;
}

function modLine(it) {
    const parts = [];
    (it.mods || []).forEach(m => parts.push(String(m.text) + ' ' + signed(num(m.value))));
    if (parts.length) return '词条：' + parts.join('、');
    return '';
}

function effectLine(it) {
    const list = (it.effects || []).map(e => String(e.name || e.text || e)).filter(Boolean);
    return list.length ? '特效：' + list.join('、') : '';
}

function baseLine(it) {
    const b = it.base || {};
    if (it.slot === 'weapon') return b.atk != null ? '攻击 ' + b.atk : '';
    if (it.slot === 'armor') return b.def != null ? '防御 ' + b.def : '';
    if (it.slot === 'trinket') return b.check != null ? '检定 +' + b.check : '';
    if (it.slot === 'skill') {
        const x = [];
        if (b.power != null) x.push('威力 ' + b.power);
        if (b.cost != null) x.push('消耗 ' + b.cost);
        return x.join(' · ');
    }
    return '';
}

/** 卡内原始字段：玩家点开就能看到「卡里到底写了什么」，不用去翻状态栏。 */
function fieldsHtml(it) {
    const f = it && it.fields;
    if (!f || typeof f !== 'object') return '<div class="wx-kv"><span>（这条记录没有原始字段快照）</span></div>';
    const rows = [];
    Object.keys(f).forEach((k) => {
        const v = f[k];
        let txt = '';
        if (v == null) txt = '—';
        else if (Array.isArray(v)) txt = v.map(x => (x && typeof x === 'object' ? JSON.stringify(x) : String(x))).join('、');
        else if (typeof v === 'object') txt = Object.keys(v).map(kk => kk + '：' + v[kk]).join('；');
        else txt = String(v);
        rows.push(`<div class="wx-kv"><b>${esc(k)}</b><span>${esc(txt)}</span></div>`);
    });
    return rows.join('') || '<div class="wx-kv"><span>（空）</span></div>';
}

/** 协议格式：基础条目 + 效果行（引擎已渲染好，这里只排版） */
function protoHtml(it) {
    const proto = it && it.proto;
    if (!proto || (!proto.core?.length && !proto.lines?.length)) return '';
    const core = (proto.core || []).map(x => `<span class="wx-pseg">${esc(x)}</span>`).join('');
    const lines = (proto.lines || []).map(x => `<div class="wx-pline">${esc(x)}</div>`).join('');
    return (core ? `<div class="wx-pblock"><b>基础条目</b><div class="wx-pcore">${core}</div></div>` : '')
        + (lines ? `<div class="wx-pblock"><b>效果行</b>${lines}</div>` : '');
}

function itemCard(it, bucket, actions) {
    // 类型显示卡里写的原词（书籍就是书籍），没有类型才退回通用槽位名
    const typeText = String(it.type || '').trim() || (SLOT_LABEL[it.slot] || '物品');
    const proto = protoHtml(it);
    const meta = [typeText];
    const bl = baseLine(it);
    if (bl && !proto) meta.push(bl);   // 有协议块时不再重复「攻击 850」
    if (it.slot === 'other') meta.push('不参与战斗');
    else if (!it.parsed) meta.push('未解析');
    // 协议数据缺失时（旧存档/未解析），退回旧的词条/特效摘要
    const extra = proto ? '' : [modLine(it), effectLine(it)].filter(Boolean).join(' ｜ ');
    // 卡里本来就写了描述，以前只在数据里躺着。直接显示出来，
    // 玩家才知道这玩意是什么、有什么用（也顺手证明「读到了」）。
    const desc = String(it.desc || '').trim();
    const eff = String(it.effectText || '').trim();
    const tags = Array.isArray(it.tags) ? it.tags.filter(Boolean) : [];
    const cnt = bucket === 'bag' && num(it.count, 1) > 1 ? ' ×' + num(it.count, 1) : '';
    const btns = (actions || []).map(a =>
        `<button type="button" class="wx-mini ${a.primary ? 'primary' : ''}" data-wx-act="${esc(a.act)}" data-name="${esc(it.name)}">${esc(a.label)}</button>`
    ).join('');
    return `<div class="wx-item">
      <div class="wx-item-head">
        ${qualityChip(it.quality)}
        <span class="wx-item-name">${esc(it.name)}${esc(cnt)}</span>
      </div>
      <div class="wx-item-meta">${esc(meta.join(' · '))}</div>
      ${tags.length ? `<div class="wx-item-tags">${tags.map(t => `<span class="wx-tag">${esc(t)}</span>`).join('')}</div>` : ''}
      ${desc ? `<div class="wx-item-desc">${esc(desc)}</div>` : ''}
      ${eff ? `<div class="wx-item-eff"><b>效果</b>${esc(eff)}</div>` : ''}
      ${proto}
      ${itemGear(it,esc)}
      ${extra ? `<div class="wx-item-extra">${esc(extra)}</div>` : ''}
      <details class="wx-item-more"><summary>卡内原始字段</summary>${fieldsHtml(it)}</details>
      ${btns ? `<div class="wx-item-acts">${btns}</div>` : ''}
    </div>`;
}

/* ---------------------------------------------------------------- 角色头 */

function heroHtml(s) {
    if (!s) {
        // 升级 1.19 后出现过「MVU 明明加载成功、插件却读不到」的情况。
        // 把探测结果直接印在这里，省得让玩家开 F12。
        const d = mvuDiag;
        const emptyHits = (d && Array.isArray(d.emptyHits)) ? d.emptyHits : [];
        const head = emptyHits.length
            ? ('找到了 MVU 对象（' + emptyHits.join(' / ') + '），但读不到变量。'
                + '通常是还没进入角色会话，或卡内变量尚未初始化；插件会继续等待并自动接入。')
            : '未检测到 MVU 变量，角色数据不可用。';
        const diag = d
            ? '<div style="margin-top:8px;font-size:11px;line-height:1.7;opacity:.72">'
                + 'MVU 命中：' + esc(d.hit || '无') + (d.adapted ? '（变量 API 适配）' : '') + '<br>'
                + '候选：' + esc((d.seen || []).join(' / ') || '一个都没看到') + '<br>'
                + (emptyHits.length ? ('对象在但读不到：' + esc(emptyHits.join(' / ')) + '<br>') : '')
                + 'iframe：' + (d.frames || 0) + ' 个，其中带 Mvu ' + (d.frameHits || 0) + ' 个<br>'
                + '酒馆助手：' + esc(d.th || '未探测') + ' · API ' + esc(d.thApi || '无') + '<br>'
                + '等待：' + (d.watching ? ('进行中（第 ' + d.tries + ' 次）') : '未启动或已结束')
                + (d.from ? '（来源 ' + esc(d.from) + '）' : '')
                + '</div>'
            : '';
        return '<div class="wx-char-empty">' + esc(head) + diag + '</div>';
    }
    const h = s.hero || {};
    const attrs = h.attrs || {};
    const attrKeys = Object.keys(attrs);
    const pools = s.pools || {};

    const poolBar = (k, cls) => {
        const p = pools[k];
        if (!p || !p.max) return '';
        const w = Math.max(0, Math.min(100, Math.round((p.cur / p.max) * 100)));
        return `<div class="wx-pool">
            <span class="wx-pool-k">${esc(p.label)}</span>
            <span class="wx-pool-v">${p.cur} / ${p.max}</span>
            <i class="wx-pool-bar ${cls}"><b style="width:${w}%"></b></i>
        </div>`;
    };

    const attrHtml = attrKeys.map(k =>
        `<span class="wx-stat"><b>${esc(k)}</b>${esc(attrs[k])}</span>`).join('');

    const derived = [
        h.equipAtk ? '装备攻击 ' + h.equipAtk : '',
        h.equipDef ? '装备防御 ' + h.equipDef : '',
        h.equipCheck ? '装备检定 +' + h.equipCheck : '',
        h.attrPoints ? '未分配属性点 ' + h.attrPoints : '',
    ].filter(Boolean).join(' ｜ ');

    return `<div class="wx-char-hero-in">
      <div class="wx-char-title">
        <span class="wx-char-lv">Lv.${esc(num(h.level, 1))}</span>
        <span class="wx-char-tier">${esc(h.tier || '未分层')}</span>
        ${h.tierCoef ? `<span class="wx-char-coef">层级系数 ×${esc(h.tierCoef)}</span>` : ''}
      </div>
      <div class="wx-stat-row">${attrHtml}</div>
      <div class="wx-pool-row">${poolBar('hp', 'hp')}${poolBar('mp', 'mp')}${poolBar('sp', 'sp')}</div>
      ${derived ? `<div class="wx-char-derived">${esc(derived)}</div>` : ''}
    </div>`;
}

/* ---------------------------------------------------------------- 装备页 */

function bodyEquip(s) {
    if (!s) return '<div class="wx-char-empty">未检测到 MVU 变量。</div>';
    const list = s.equip || [];
    if (!list.length) return '<div class="wx-char-empty">身上还没有穿戴任何东西。</div>';

    const groups = {};
    list.forEach(it => { const k = it.slot || ''; (groups[k] = groups[k] || []).push(it); });

    return SLOT_ORDER.filter(k => groups[k]).map(k => {
        const items = groups[k].map(it => itemCard(it, 'equip', [{ act: 'unequip', label: '卸下' }])).join('');
        return `<div class="wx-slotgrp">
          <div class="wx-slotgrp-h">${esc(SLOT_LABEL[k] || k || '其他')}</div>
          ${items}
        </div>`;
    }).join('');
}

/* ---------------------------------------------------------------- 背包页 */

function bodyBag(s) {
    if (!s) return '<div class="wx-char-empty">未检测到 MVU 变量。</div>';
    const all = s.bag || [];
    // 分组按**卡内类型原词**（书籍 / 其它 / 杂物 / 材料…），和角色卡状态栏保持一致。
    // 以前按插件槽位分组，卡里写「书籍」的东西会被归到「材料 / 消耗品」里，
    // 玩家一眼就对不上号。
    const groupKey = it => String(it.type || '').trim() || (SLOT_LABEL[it.slot] || '其他');
    const keys = [];
    const counts = {};
    all.forEach(it => {
        const k = groupKey(it);
        if (!(k in counts)) { counts[k] = 0; keys.push(k); }
        counts[k] += 1;
    });
    const chips = [['all', '全部', all.length]]
        .concat(keys.map(k => [k, k, counts[k]]));

    const chipHtml = chips.map(([k, label, n]) =>
        `<button type="button" class="wx-chip ${filter === k ? 'on' : ''}" data-wx-filter="${esc(k)}">${esc(label)} <i>${n}</i></button>`
    ).join('');

    const shown = filter === 'all' ? all : all.filter(it => groupKey(it) === filter);
    const listHtml = shown.length
        ? shown.map(it => {
            const acts = [];
            if (it.slot === 'weapon' || it.slot === 'armor' || it.slot === 'trinket') {
                acts.push({ act: 'equip', label: '装备', primary: true });
            } else if (it.slot === 'consumable') {
                acts.push({ act: 'use', label: '使用', primary: true });
            }
            return itemCard(it, 'bag', acts);
        }).join('')
        : '<div class="wx-char-empty">这一类里没有东西。</div>';

    return `<div class="wx-chips">${chipHtml}</div><div class="wx-list">${listHtml}</div>`;
}

/* ---------------------------------------------------------------- 生产台 */

function matOptions(bag, cur) {
    const opts = ['<option value="">— 选材料 —</option>'];
    bag.forEach(it => {
        const q = it.quality ? `（${it.quality}）` : '';
        const n = num(it.count, 1) > 1 ? ` ×${num(it.count, 1)}` : '';
        const sel = cur && cur === it.name ? ' selected' : '';
        opts.push(`<option value="${esc(it.name)}"${sel}>${esc(it.name + q + n)}</option>`);
    });
    return opts.join('');
}

function bodyCraft(s) {
    if (!s) return '<div class="wx-char-empty">未检测到 MVU 变量。</div>';
    const bag = s.bag || [];
    const allSkills = craftSkills(s);

    const chips = (field, list, cur) => list.map(v =>
        `<button type="button" class="wx-chip ${cur === v ? 'on' : ''}" data-wx-pick="${field}" data-v="${esc(v)}">${esc(v)}</button>`
    ).join('');

    const matRows = form.mats.map((m, i) => `<div class="wx-matrow">
        <select data-wx-mat="${i}">${matOptions(bag, m.name)}</select>
        <input type="number" min="1" step="1" value="${esc(m.count || 1)}" data-wx-matc="${i}" aria-label="数量">
        <button type="button" class="wx-mini" data-wx-act="delmat" data-i="${i}" title="移除">×</button>
      </div>`).join('');

    // 主动技能可勾选（会真扣资源）；被动常驻，只标注不可勾
    const skillHtml = allSkills.length ? allSkills.map(it => {
        if (it.passive) {
            const lab = (it.bonus && it.bonus.labels || []).join('、');
            return `<span class="wx-skill passive" title="${esc(lab || '常驻生效')}">${esc(it.name)}<em>被动</em></span>`;
        }
        const on = form.skills.indexOf(it.name) >= 0;
        const cost = it.costText && it.costText !== '无' ? ` · ${it.costText}` : '';
        const title = it.affordable === false ? '资源不足' : '';
        return `<label class="wx-skill ${on ? 'on' : ''}${it.affordable === false ? ' short' : ''}" title="${esc(title)}">
          <input type="checkbox" data-wx-skill="${esc(it.name)}"${on ? ' checked' : ''}>
          <span>${esc(it.name)}</span><em>${esc('主动' + cost)}</em>
        </label>`;
    }).join('') : '<div class="wx-hintline">身上没有技能。</div>';

    return `<div class="wx-craft">
      <div class="wx-field"><label>类型</label><div class="wx-chips">${chips('type', TYPES, form.type)}</div></div>
      <div class="wx-field"><label>行业</label><div class="wx-chips">${chips('industry', INDUSTRY, form.industry)}</div></div>
      <div class="wx-field"><label>品质</label><div class="wx-chips">${chips('quality', QUALITY, form.quality)}</div></div>
      <div class="wx-field"><label>名称</label>
        <input type="text" class="wx-input" data-wx-f="name" value="${esc(form.name)}" placeholder="例如：霜铁长剑">
      </div>
      <div class="wx-field"><label>材料</label>
        <div class="wx-mats">${matRows}
          <button type="button" class="wx-mini add" data-wx-act="addmat">+ 加一种材料</button>
        </div>
      </div>
      <div class="wx-field"><label>技能</label>
        <div class="wx-skills">${skillHtml}</div>
      </div>
      <div class="wx-hintline">被动常驻生效；主动需勾选，勾了会真扣资源。</div>
      <div class="wx-craft-acts">
        <button type="button" class="wx-btn ghost" data-wx-act="precheck">预检</button>
        <button type="button" class="wx-btn primary" data-wx-act="make"${busy ? ' disabled' : ''}>制作</button>
      </div>
      <div id="wx-craft-out" class="wx-craft-out">${craftOutHtml()}</div>
    </div>`;
}

/** 技能清单：优先用 craft_link 的（带主动/被动与消耗），拿不到就退回快照。 */
function craftSkills(s) {
    let list = [];
    try { list = ctx?.craft?.skills?.() || []; } catch (e) { list = []; }
    if (list.length) return list;
    return (s.skills || []).map(x => ({ name: x.name, passive: false, quality: x.quality, costText: '无', affordable: true }));
}

function chanceLine(dc, fixed) {
    const need = dc - fixed;                     // 需要的 d20 值
    const p = need <= 1 ? 1 : (need > 20 ? 0 : (21 - need) / 20);
    const refine = dc + 20 - fixed;
    const pr = refine <= 1 ? 1 : (refine > 20 ? 0 : (21 - refine) / 20);
    return {
        rate: Math.round(p * 100),
        refineRate: Math.round(pr * 100),
        needRoll: need,
        refineRoll: refine,
    };
}

/** 「需 d20 ≥ N」写成人话：必成 / 不可能 / 具体值。 */
function rollHint(n) {
    if (n <= 1) return '必成';
    if (n > 20) return '满骰也不够';
    return 'd20 ≥ ' + n;
}

function craftOutHtml() {
    if (!pre && !lastRes) return '<div class="wx-hintline">填好参数点「预检」，看看这一炉能不能成。</div>';

    const out = [];

    if (lastRes && lastRes.ok !== undefined && lastRes.grade) {
        const ok = lastRes.ok;
        out.push(`<div class="wx-result ${ok ? 'ok' : 'bad'}">
          <b>${esc(lastRes.grade || '')}</b>
          <span>${esc(lastRes.summary || '')}</span>
        </div>`);
    }

    if (pre) {
        const b = pre.bonus || {};
        const dc = pre.needDC;
        const c = chanceLine(dc, b.fixed || 0);
        const dcParts = (pre.dc && pre.dc.parts || [])
            .map(p => `${p.label} ${p.value}`).join(' + ');

        const lacks = []
            .concat((pre.missing || []).map(m => `缺 ${m.name}×${m.need}`))
            .concat((pre.short || []).map(m => `${m.name} 不够（要 ${m.need}，有 ${m.have}）`))
            .concat((pre.lowQuality || []).map(m => `${m.name} 品质不足（要 ${m.need}，有 ${m.have}）`));

        const res = pre.resources || { need: {}, have: {}, lack: [] };
        const resText = `HP ${num(res.need.hp)} / MP ${num(res.need.mp)} / SP ${num(res.need.sp)}`;
        const resBad = (res.lack || []).length || (res.blocked || []).length;

        const refineTip = c.refineRate > 0
            ? `；精益求精 ${c.refineRate}%（${rollHint(c.refineRoll)}）`
            : '';

        out.push(`<div class="wx-pre">
          <div class="wx-pre-row"><span>难度 DC</span><b>${esc(dc)}</b><em>${esc(dcParts)}</em></div>
          <div class="wx-pre-row"><span>固定值</span><b>${esc(b.fixed)}</b><em>${esc((b.parts || []).map(p => p.label + ' ' + p.value).join(' + '))}</em></div>
          <div class="wx-pre-row"><span>成功率</span><b class="${c.rate > 0 ? 'ok' : 'bad'}">${c.rate}%</b><em>${esc(rollHint(c.needRoll) + refineTip)}</em></div>
          <div class="wx-pre-row"><span>资源</span><b class="${resBad ? 'bad' : ''}">${esc(resText)}</b>${resBad ? `<em>不足：${esc((res.lack || []).concat((res.blocked || []).map(x => x.name || '')).join(' / '))}</em>` : ''}</div>
          ${pre.reachable ? '' : '<div class="wx-pre-warn">满骰也够不到这条 DC —— 缺的是「生产加成」装备或技能，不是这张卡做不了。</div>'}
          ${lacks.length ? `<div class="wx-pre-warn">${esc(lacks.join('；'))}</div>` : ''}
        </div>`);
    }

    return out.join('');
}

/* ---------------------------------------------------------------- 配方页 */

function bodyRecipes() {
    let map = {};
    try { map = ctx?.craft?.recipes?.() || {}; } catch (e) { map = {}; }
    const keys = Object.keys(map);
    if (!keys.length) return '<div class="wx-char-empty">还没有记录任何配方。第一次成功制作时会自动存下来。</div>';

    const cards = keys.map(k => {
        const r = map[k] || {};
        const mats = (r.materials || []).map(m => `${m.name}×${m.count}`).join('、');
        const btns = [
            { act: 'useRecipe', label: '套用', primary: true },
            { act: 'delRecipe', label: '删除' },
        ].map(a => `<button type="button" class="wx-mini ${a.primary ? 'primary' : ''}" data-wx-act="${a.act}" data-key="${esc(k)}">${esc(a.label)}</button>`).join('');
        return `<div class="wx-item">
          <div class="wx-item-head">${qualityChip(r.quality)}<span class="wx-item-name">${esc(r.name || k)}</span></div>
          <div class="wx-item-meta">${esc([r.type, r.industry].filter(Boolean).join(' · '))}</div>
          <div class="wx-item-extra">${esc(mats || '（无材料记录）')}</div>
          <div class="wx-item-acts">${btns}</div>
        </div>`;
    }).join('');
    return `<div class="wx-list">${cards}</div>`;
}

/* ---------------------------------------------------------------- 渲染 */

function paintHero() {
    const el = $('#wx-char-hero');
    if (el) el.innerHTML = heroHtml(snapCache);
}

function paintTabs() {
    const s = snapCache;
    const n = k => (s ? (s[k] || []).length : 0);
    let rn = 0;
    try { rn = Object.keys(ctx?.craft?.recipes?.() || {}).length; } catch (e) { rn = 0; }
    const counts = { equip: n('equip'), bag: n('bag'), craft: '', recipes: rn || '' };
    const tabs = [['equip', '装备'], ['bag', '背包'], ['craft', '生产台'], ['recipes', '配方']];
    const html = tabs.map(([k, label]) => {
        const c = counts[k];
        return `<button type="button" class="wx-ctab ${tab === k ? 'on' : ''}" data-wx-ctab="${k}">${label}${c !== '' ? `<i>${c}</i>` : ''}</button>`;
    }).join('');
    const el = $('#wx-char-tabs');
    if (el) el.innerHTML = html;
}

function paintBody() {
    const el = $('#wx-char-body');
    if (!el) return;
    const s = snapCache;
    if (tab === 'equip') el.innerHTML = bodyEquip(s);
    else if (tab === 'bag') el.innerHTML = bodyBag(s);
    else if (tab === 'craft') el.innerHTML = bodyCraft(s);
    else el.innerHTML = bodyRecipes();
}

function paintAll() {
    snapCache = snapshot();
    paintHero();
    paintTabs();
    paintBody();
}

/* ---------------------------------------------------------------- 交互 */

async function act(a) {
    if (busy) return;
    busy = true;
    try {
        const r = await ctx.items.act(a);
        if (r && r.ok) toast(r.summary || '已操作', 'ok');
        else toast(failText(r), 'err');
    } catch (e) {
        toast('操作失败：' + String(e && e.message || e), 'err');
    } finally {
        busy = false;
        paintAll();
    }
}

function failText(r) {
    const map = {
        not_in_bag: '背包里没有这件东西',
        not_in_equip: '身上没穿这件',
        no_slot: '这件东西没有可穿戴的位置',
        not_usable: '这件东西不能直接使用',
        not_ready: 'MVU 未就绪',
        no_data: '读不到角色数据',
    };
    if (!r) return '操作失败';
    return map[r.reason] || ('操作失败（' + String(r.reason || '未知') + '）');
}

function collectSpec() {
    const mats = form.mats
        .filter(m => String(m.name || '').trim())
        .map(m => ({
            name: String(m.name).trim(),
            quality: qualityOf(m.name),
            count: Math.max(1, Math.round(num(m.count, 1))),
        }));
    return {
        type: form.type,
        industry: form.industry,
        quality: form.quality,
        name: String(form.name || '').trim() || defaultName(),
        materials: mats,
    };
}

function qualityOf(name) {
    const s = snapCache;
    if (!s) return form.quality;
    const hit = (s.bag || []).find(x => x.name === name);
    return (hit && hit.quality) || form.quality;
}

function defaultName() {
    const n = { 锻造: '无名兵器', 炼金: '无名药剂', 烹饪: '无名菜式', 裁缝: '无名衣甲' };
    return n[form.industry] || '无名之物';
}

async function doPrecheck() {
    if (!ctx?.craft?.precheck) { toast('生产系统未启用', 'err'); return; }
    const spec = collectSpec();
    if (!spec.materials.length) { toast('先选材料', 'warn'); return; }
    pre = ctx.craft.precheck(spec, { useSkills: form.skills.slice() });
    lastRes = null;
    const el = $('#wx-craft-out');
    if (el) el.innerHTML = craftOutHtml();
}

async function doMake() {
    if (busy) return;
    if (!ctx?.craft?.make) { toast('生产系统未启用', 'err'); return; }
    const spec = collectSpec();
    if (!spec.materials.length) { toast('先选材料', 'warn'); return; }

    busy = true;
    const el = $('#wx-craft-out');
    if (el) el.innerHTML = '<div class="wx-hintline">正在结算……</div>';
    try {
        const r = await ctx.craft.make({ spec, times: 1, useSkills: form.skills.slice() });
        lastRes = r || null;
        pre = (r && r.pre) || pre;
        if (!r || r.ok === false) toast(r && r.reason === 'resources' ? '资源不足' : '这一炉没成', 'warn');
        else toast(r.grade === '精益求精' ? '精益求精！' : '制作成功', 'ok');
    } catch (e) {
        lastRes = { ok: false, grade: '异常', summary: String(e && e.message || e) };
        toast('制作失败：' + String(e && e.message || e), 'err');
    } finally {
        busy = false;
        paintAll();
    }
}

function applyRecipe(key) {
    let r = null;
    try { r = ctx?.craft?.recipe?.(key); } catch (e) { r = null; }
    if (!r) { toast('读不到这条配方', 'err'); return; }
    form = {
        type: r.type || '成品',
        industry: r.industry || '锻造',
        quality: r.quality || '普通',
        name: r.name || '',
        mats: (r.materials || []).map(m => ({ name: m.name, count: m.count })),
        skills: [],
    };
    if (!form.mats.length) form.mats = [{ name: '', count: 1 }];
    tab = 'craft';
    pre = null;
    lastRes = null;
    paintAll();
    toast('已回填配方，可再点「预检」', 'ok');
}

function onHostClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;

    const tabBtn = t.closest('[data-wx-ctab]');
    if (tabBtn) { tab = tabBtn.getAttribute('data-wx-ctab'); paintTabs(); paintBody(); return; }

    const fBtn = t.closest('[data-wx-filter]');
    if (fBtn) { filter = fBtn.getAttribute('data-wx-filter'); paintBody(); return; }

    const pick = t.closest('[data-wx-pick]');
    if (pick) {
        const field = pick.getAttribute('data-wx-pick');
        const v = pick.getAttribute('data-v');
        if (field === 'type') form.type = v;
        if (field === 'industry') form.industry = v;
        if (field === 'quality') form.quality = v;
        pre = null; lastRes = null;
        paintBody();
        return;
    }

    const btn = t.closest('[data-wx-act]');
    if (!btn) return;
    const a = btn.getAttribute('data-wx-act');
    const name = btn.getAttribute('data-name');
    const key = btn.getAttribute('data-key');
    const i = Number(btn.getAttribute('data-i'));

    if (a === 'equip') { act({ kind: 'equip', name }); return; }
    if (a === 'unequip') { act({ kind: 'unequip', name }); return; }
    if (a === 'use') { act({ kind: 'use', name, times: 1 }); return; }

    if (a === 'addmat') { form.mats.push({ name: '', count: 1 }); paintBody(); return; }
    if (a === 'delmat') {
        if (form.mats.length <= 1) { form.mats = [{ name: '', count: 1 }]; }
        else form.mats.splice(i, 1);
        paintBody();
        return;
    }
    if (a === 'precheck') { doPrecheck(); return; }
    if (a === 'make') { doMake(); return; }
    if (a === 'useRecipe') { applyRecipe(key); return; }
    if (a === 'delRecipe') {
        try { ctx.craft.drop(key); } catch (err) { /* noop */ }
        toast('已删除配方', 'ok');
        paintTabs(); paintBody();
        return;
    }
}

function onHostInput(e) {
    const t = e.target;
    if (!t || !t.getAttribute) return;

    const f = t.getAttribute('data-wx-f');
    if (f === 'name') { form.name = t.value; return; }

    const mi = t.getAttribute('data-wx-mat');
    if (mi != null) {
        const idx = Number(mi);
        if (form.mats[idx]) form.mats[idx].name = t.value;
        pre = null; lastRes = null;
        return;
    }

    const mc = t.getAttribute('data-wx-matc');
    if (mc != null) {
        const idx = Number(mc);
        if (form.mats[idx]) form.mats[idx].count = Math.max(1, Math.round(num(t.value, 1)));
        pre = null; lastRes = null;
        return;
    }

    const sk = t.getAttribute('data-wx-skill');
    if (sk != null) {
        const on = !!t.checked;
        const i = form.skills.indexOf(sk);
        if (on && i < 0) form.skills.push(sk);
        if (!on && i >= 0) form.skills.splice(i, 1);
        const lab = t.closest('.wx-skill');
        if (lab) lab.classList.toggle('on', on);
        pre = null; lastRes = null;
    }
}

/* ---------------------------------------------------------------- 生命周期 */

export function renderCharacter(c, hostEl) {
    ctx = c;
    host = hostEl;
    if (!host) return;
    // 每次渲染前取一次 MVU 探测结果，空状态里要显示
    try { mvuDiag = (ctx && typeof ctx.mvuDiag === 'function') ? ctx.mvuDiag() : null; } catch (_) { mvuDiag = null; }
    host.innerHTML = `<div class="wx-char">
      <div class="wx-char-hero" id="wx-char-hero"></div>
      <div class="wx-char-tabs" id="wx-char-tabs"></div>
      <div class="wx-char-body" id="wx-char-body"></div>
    </div>`;
    if (!host.__woaCharBound) {
        host.addEventListener('click', onHostClick);
        host.addEventListener('input', onHostInput);
        host.addEventListener('change', onHostInput);
        host.__woaCharBound = true;
    }
    paintAll();
}

export function refreshCharacter(c) {
    if (c) ctx = c;
    if (!host) return;
    try { mvuDiag = (ctx && typeof ctx.mvuDiag === 'function') ? ctx.mvuDiag() : null; } catch (_) { mvuDiag = null; }
    paintAll();
}

/** 外部（生产成功后 / 换聊天）切到某个子页。 */
export function showCharacterTab(name) {
    if (!name) return;
    tab = name;
    paintTabs();
    paintBody();
}

/**
 * 纯字符串渲染：不碰 DOM，直接返回整页 HTML。
 * 用途：离线预览（docs/preview_character.html）与不需要真实 DOM 的测试。
 * 会临时借用模块状态，返回前原样还原。
 */
export function renderToHTML(c, view, opts) {
    const saved = { ctx, snap: snapCache, tab, pre, lastRes };
    ctx = c;
    snapCache = (function () {
        try { return (c.items && c.items.snapshot) ? c.items.snapshot() : null; } catch (e) { return null; }
    })();
    const t = view || 'equip';
    tab = t;
    if (opts && opts.pre !== undefined) pre = opts.pre;
    if (opts && opts.lastRes !== undefined) lastRes = opts.lastRes;
    const s = snapCache;
    const bodyHtml = t === 'equip' ? bodyEquip(s)
        : t === 'bag' ? bodyBag(s)
            : t === 'craft' ? bodyCraft(s)
                : bodyRecipes();

    const tabsHtml = [['equip', '装备'], ['bag', '背包'], ['craft', '生产台'], ['recipes', '配方']]
        .map(([k, label]) => {
            let extra = '';
            if (k === 'equip' || k === 'bag') extra = s ? `<i>${(s[k] || []).length}</i>` : '';
            if (k === 'recipes') {
                let rn = 0;
                try { rn = Object.keys(ctx?.craft?.recipes?.() || {}).length; } catch (e) { rn = 0; }
                if (rn) extra = `<i>${rn}</i>`;
            }
            return `<button type="button" class="wx-ctab ${t === k ? 'on' : ''}">${esc(label)}${extra}</button>`;
        }).join('');

    const html = `<div class="wx-char">
      <div class="wx-char-hero">${heroHtml(s)}</div>
      <div class="wx-char-tabs">${tabsHtml}</div>
      <div class="wx-char-body">${bodyHtml}</div>
    </div>`;

    ctx = saved.ctx; snapCache = saved.snap; tab = saved.tab; pre = saved.pre; lastRes = saved.lastRes;
    return html;
}

export function teardownCharacter() {
    if (host && host.__woaCharBound) {
        host.removeEventListener('click', onHostClick);
        host.removeEventListener('input', onHostInput);
        host.removeEventListener('change', onHostInput);
        host.__woaCharBound = false;
    }
    host = ctx = null;
    snapCache = null;
    pre = lastRes = null;
    form = newForm();
    tab = 'equip';
    filter = 'all';
}

export default { renderCharacter, refreshCharacter, showCharacterTab, teardownCharacter };
