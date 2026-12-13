/**
 * ui/character_v2.js — 角色页 v2（按原型重排：纵向分区，不再用子 tab）
 * ============================================================================
 * 为什么重做：原型里「角色头 → 装备 → 持有物 → 物品栏 → 技能」是一屏纵向流，
 * 玩家一眼能看到全身；旧版拆成「装备 / 背包 / 生产台 / 配方」四个子 tab，
 * 每次都要先切一次。生产台已独立成「工坊」tab，这里只留角色自身。
 *
 * 数据只读 ctx.items.snapshot()，动作只发 {kind:'equip'|'unequip'|'use'}，
 * 写 MVU 的活仍然全在 core/item_link.js。
 */

import { importFromSnapshot, SLOT_DEFS } from '../src/character-sheet.js';

/* 插件记录的槽位只有大类（weapon/armor/trinket/other），分成细分槽会出现
   一堆永远空的格子。这里按大类显示，槽名用中文。 */
const SLOT_ORDER = [
    ['weapon', '武器'],
    ['armor', '防具'],
    ['trinket', '饰品'],
    ['other', '衣物 · 护符'],
];
const SLOT_LABEL = SLOT_ORDER.reduce((m, [k, v]) => (m[k] = v, m), {});
const CATS = ['全部', '武器', '防具', '消耗', '材料', '杂物'];

let ctx = null, host = null, snapCache = null, sheetCache = null;
let filter = '全部';
let sheetItem = null;

function esc(x) { return ctx?.esc?.(x) ?? String(x ?? ''); }
function toast(m, t) { ctx?.toast?.(m, t); }
function num(v, d) { const n = Number(v); return isFinite(n) ? n : (d || 0); }

function snapshot() {
    try { return ctx?.items?.snapshot?.() || null; } catch (e) { return null; }
}
function snap() {
    if (!snapCache) snapCache = snapshot();
    return snapCache;
}
function sheet() {
    if (!sheetCache) {
        // 优先读插件影子状态（分聊天持久化）；没有就由当前 MVU 快照导入。
        try { sheetCache = ctx?.characterSheet?.get?.() || null; } catch (_) { sheetCache = null; }
        if (!sheetCache) sheetCache = importFromSnapshot(snap() || {}, { scope: ctx?.scope || '' });
    }
    return sheetCache;
}

/* ---------------------------------------------------------------- 品质 */

const Q_COLOR = {
    普通: '#9a9187', 优良: '#6e9e5a', 稀有: '#4a80b8',
    史诗: '#8c5fb0', 传说: '#c9852f', 神话: '#e3c46a', 唯一: '#e05a6a',
};
function qColor(q) { return Q_COLOR[String(q || '普通')] || Q_COLOR['普通']; }

function qChip(q) {
    const name = String(q || '普通');
    return `<span class="wv-q" style="--qc:${qColor(name)}">${esc(name)}</span>`;
}

/* ---------------------------------------------------------------- 协议块 */

function protoBlock(it) {
    const p = it && it.proto;
    if (!p || (!(p.core || []).length && !(p.lines || []).length)) return '';
    const core = (p.core || []).map(x => `<span class="wv-ps">${esc(x)}</span>`).join('');
    const lines = (p.lines || []).map(x => `<div class="wv-pl">${esc(x)}</div>`).join('');
    return (core ? `<div class="wv-pb"><b>基础条目</b><div class="wv-pc">${core}</div></div>` : '')
        + (lines ? `<div class="wv-pb"><b>效果行</b>${lines}</div>` : '');
}

/* ---------------------------------------------------------------- 角色头 */

function portraitHtml(id) {
    const name = String((id && id.name) || '');
    const initial = name === '主角' ? '你' : (name.slice(0, 1) || '你');
    const src = String((id && id.portrait) || '');
    // 只接受本地 data:image；远程图不在这里加载，避免角色卡带外部请求。
    if (/^data:image\//i.test(src)) {
        return `<div class="wv-portrait"><img src="${esc(src)}" alt=""></div>`;
    }
    return `<div class="wv-portrait" aria-hidden="true"><span>${esc(initial)}</span></div>`;
}

function headHtml(s, sh) {
    if (!s) return `<div class="wv-empty">未检测到 MVU 变量，角色数据不可用。</div>`;
    const id = (sh && sh.identity) || {};
    const pools = (sh && sh.pools) || {};
    const d = (sh && sh.derived) || {};
    const tags = (id.classes || []).concat(id.identities || []).filter(Boolean).slice(0, 3);
    const bar = (k, cls) => {
        const p = pools[k];
        if (!p || !p.max) return '';
        const w = Math.max(0, Math.min(100, Math.round((p.cur / p.max) * 100)));
        return `<div class="wv-pool"><span class="wv-pk">${esc(p.label || k.toUpperCase())}</span>
            <i class="wv-pbar ${cls}"><b style="width:${w}%"></b></i>
            <span class="wv-pv">${p.cur}/${p.max}</span></div>`;
    };
    const meta = [
        d.atk ? '攻击 ' + d.atk : '',
        d.def ? '防御 ' + d.def : '',
        d.check ? '检定 +' + d.check : '',
    ].filter(Boolean).join(' · ');
    const tierCoef = d.tierCoef ? ' · 系数 ×' + d.tierCoef : '';
    return `<div class="wv-hero">
        ${portraitHtml(id)}
        <div class="wv-hero-main">
            <div class="wv-hero-top">
                <span class="wv-name">${esc(id.name || s.heroName || '主角')}</span>
                <span class="wv-race">${esc(id.race || '旅者')}</span>
            </div>
            <div class="wv-sub">生命层级 ${esc(id.tier || '未分层')} · Lv.${esc(num(id.level, 1))}${tierCoef}</div>
            ${tags.length ? `<div class="wv-idtags">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
            <div class="wv-bars">${bar('hp', 'hp')}${bar('mp', 'mp')}${bar('sp', 'sp')}</div>
            ${meta ? `<div class="wv-hero-meta">${esc(meta)}</div>` : ''}
        </div>
    </div>`;
}

/** 原型属性面板：五维 → 五维检定 → 战斗修正 → 攻防/生产/状态效果。 */
function attrPanelHtml(sh) {
    if (!sh) return '';
    const attrs = sh.attrs || {};
    const names = Object.keys(attrs);
    const checks = sh.derived && sh.derived.checks || {};
    const combat = sh.derived && sh.derived.combat || {};
    const d = sh.derived || {};
    const effects = sh.effects || [];
    if (!names.length && !effects.length && !d.atk && !d.def) return '';

    const attrCells = names.map(n => `<div class="wv-stat"><b>${esc(n)}</b><span>${esc(num(attrs[n]))}</span></div>`).join('');
    const checkCells = names.map(n => `<div class="wv-stat mini"><b>${esc(n)}检定</b><span>${esc(num(checks[n]))}</span></div>`).join('');
    const combatCells = [
        ['命中', combat.hit], ['闪避', combat.eva], ['先攻', combat.init], ['抵抗', combat.resist],
    ].map(([k, v]) => `<div class="wv-stat mini"><b>${esc(k)}</b><span>${esc(num(v))}</span></div>`).join('');
    const extra = [
        ['攻击', d.atk], ['防御', d.def], ['生产检定', d.craftChecks],
    ].map(([k, v]) => `<div class="wv-stat mini"><b>${esc(k)}</b><span>${esc(num(v))}</span></div>`).join('');
    const effectHtml = effects.length
        ? effects.slice(0, 3).map(e => `<span class="wv-eff" title="${esc(e.effect || '')}">${esc(e.name || e)}${e.stacks > 1 ? ' ×' + e.stacks : ''}${e.remain ? ' · ' + esc(e.remain) : ''}</span>`).join('')
        : '<span class="wv-eff empty">无</span>';

    return `<div class="wv-sec wv-attr-panel">
        <div class="wv-sh"><b>属性面板</b><span>${esc(num(d.attrPoints))} 点可用</span></div>
        ${attrCells ? `<div class="wv-stat-grid">${attrCells}</div>` : ''}
        ${checkCells ? `<div class="wv-stat-label">五维检定</div><div class="wv-stat-grid">${checkCells}</div>` : ''}
        <div class="wv-stat-label">战斗修正</div><div class="wv-stat-grid">${combatCells}</div>
        <div class="wv-stat-label">攻防与生产</div><div class="wv-stat-grid">${extra}</div>
        <div class="wv-stat-label">状态效果</div><div class="wv-effects">${effectHtml}</div>
    </div>`;
}

/* ---------------------------------------------------------------- 装备槽 */

function slotsHtml(s, sh) {
    const eq = (sh && sh.equipment) || { slots: {}, loose: [], list: [] };
    const slots = eq.slots || {};
    const cells = SLOT_DEFS.map(def => {
        const list = slots[def.key] || [];
        const it = list[0];
        if (!it) return `<div class="wv-slot empty"><span class="wv-sk">${esc(def.label)}</span><span class="wv-sv">空</span></div>`;
        return `<div class="wv-slot has" data-wv-open="${esc(it.name)}" data-wv-src="equip" style="--qc:${qColor(it.quality)}">
            <span class="wv-sk">${esc(def.label)}</span>
            <span class="wv-sv">${esc(it.name)}</span>
        </div>`;
    }).join('');
    const loose = (eq.loose || []).filter(it => !slots.other || slots.other.indexOf(it) < 0);
    const looseHtml = loose.length
        ? `<div class="wv-loose">${loose.map(it => `<span class="wv-lt" data-wv-open="${esc(it.name)}" data-wv-src="equip" style="--qc:${qColor(it.quality)}">${esc(it.name)}</span>`).join('')}</div>`
        : '';
    const total = (eq.list || []).length;
    return `<div class="wv-sec"><div class="wv-sh"><b>装备</b><span>${total} 件</span></div>
        <div class="wv-slots wv-slots-v2">${cells}</div>${looseHtml}</div>`;
}

/* ---------------------------------------------------------------- 行（持有物/物品栏共用） */

/** 行内一句话摘要：让玩家不点开也知道这玩意值多少 */
function brief(it) {
    const b = it.base || {};
    const core = (it.proto && it.proto.core) || [];
    if (it.slot === 'weapon' && b.atk != null) return '攻击 ' + b.atk;
    if (it.slot === 'armor' && b.def != null) return '防御 ' + b.def + (it.bonus && it.bonus.hp ? ' · HP+' + it.bonus.hp : '');
    if (it.slot === 'skill' && b.power != null) return '威力 ' + b.power;
    if (it.slot === 'skill' && b.cost != null) return '消耗 ' + b.cost;
    return core[0] ? String(core[0]).replace(/[［］]/g, '') : '';
}

function row(it, src, badge) {
    const tags = (it.tags || []).slice(0, 3).join(' · ');
    const br = brief(it);
    // 卡里标签本身就写着「攻击: 160」时，别再拼一遍「攻击 160」。
    // 归一化掉冒号/空格再比，否则“攻击: 160”和“攻击 160”永远对不上。
    const norm = (x) => String(x || '').replace(/[\s:：]/g, '');
    const dup = br && (it.tags || []).some(t => norm(t).indexOf(norm(br)) >= 0);
    const line2 = [tags, dup ? '' : br].filter(Boolean).join(' · ');
    const cnt = src === 'bag' && num(it.count, 1) > 1 ? ' ×' + num(it.count, 1) : '';
    return `<div class="wv-row" data-wv-open="${esc(it.name)}" data-wv-src="${src}" style="--qc:${qColor(it.quality)}">
        <span class="wv-rdot"></span>
        <span class="wv-rmain">
            <span class="wv-r1">${esc(it.name)}${esc(cnt)}
                ${badge ? `<span class="wv-rbadge">${esc(badge)}</span>` : ''}
                <span class="wv-rty">${esc(it.type || SLOT_LABEL[it.slot] || '物品')}</span>
            </span>
            <span class="wv-r2">${esc(line2 || '—')}</span>
        </span>
        ${qChip(it.quality)}
    </div>`;
}

/* 插件只有「背包」与「装备」两个桶，没有原型那种「持有物」容器，
   所以不再单列持有物区，避免同一件东西出现两次。 */

function invHtml(s) {
    if (!s) return '';
    // 物品 = 背包 + 已装备；装备过的标「已装备」，不另开一区
    const list = (s.bag || []).map(it => ({ it, src: 'bag', badge: '' }))
        .concat((s.equip || []).map(it => ({ it, src: 'equip', badge: '已装备' })));
    const catOf = (it) => (it.slot === 'weapon' ? '武器'
        : (it.slot === 'armor' || it.slot === 'trinket') ? '防具'
        : it.slot === 'consumable' ? '消耗'
        : it.slot === 'material' ? '材料' : '杂物');
    const chips = CATS.map(c => {
        const n = c === '全部' ? list.length : list.filter(x => catOf(x.it) === c).length;
        return `<button type="button" class="wv-chip ${filter === c ? 'on' : ''}" data-wv-filter="${esc(c)}">${esc(c)} ${n}</button>`;
    }).join('');
    const shown = list.filter(x => filter === '全部' || catOf(x.it) === filter);
    return `<div class="wv-sec"><div class="wv-sh"><b>物品</b><span>${list.length} 件</span></div>
        <div class="wv-chips">${chips}</div>
        ${shown.length ? shown.map(x => row(x.it, x.src, x.badge)).join('') : '<div class="wv-empty">没有符合条件的物品</div>'}</div>`;
}

/* ---------------------------------------------------------------- 技能卡 */

function schoolOf(it) {
    const t = (it.tags || []).join(' ');
    const m = t.match(/力量|敏捷|体质|智力|精神|根骨|悟性|神识|气运|感知/);
    return m ? m[0] : '—';
}

function skillHtml(s) {
    const list = (s && s.skills) || [];
    if (!list.length) return '';
    return `<div class="wv-sec"><div class="wv-sh"><b>技能</b><span>${list.length} 个</span></div>
        <div class="wv-skills">${list.map(it => {
            const p = it.proto || {};
            const first = (p.lines && p.lines[0]) || (p.core && p.core[0]) || '';
            const kind = /被动/.test((it.tags || []).join('')) ? '被动' : '主动';
            const cost = it.base && it.base.cost != null ? it.base.cost : null;
            return `<div class="wv-skc ${it.quality === '神话' ? 'hi' : ''}" data-wv-open="${esc(it.name)}" data-wv-src="skill" style="--qc:${qColor(it.quality)}">
                <div class="wv-skh"><span class="wv-skk">${esc(kind)}</span>${cost != null ? `<span class="wv-skcost">耗 ${cost}</span>` : ''}</div>
                <div class="wv-skw">${esc(schoolOf(it))}</div>
                <div class="wv-skn">${esc(it.name)}</div>
                <div class="wv-skl">${esc(String(first).slice(0, 46))}</div>
                <div class="wv-skf"><span class="wv-sqq">${esc(it.quality || '普通')}</span>
                    ${it.base && it.base.power != null ? `<span>威力 ${it.base.power}</span>` : ''}</div>
            </div>`;
        }).join('')}</div></div>`;
}

/* ---------------------------------------------------------------- 详情浮层 */

function findItem(name, src) {
    const s = snap() || {};
    const pool = src === 'equip' ? (s.equip || []) : src === 'skill' ? (s.skills || []) : (s.bag || []).concat(s.equip || []);
    return pool.find(x => x.name === name) || null;
}

function sheetHtml(it, src) {
    if (!it) return '';
    const tags = (it.tags || []).map(t => `<span class="wv-tag">${esc(t)}</span>`).join('');
    const desc = it.desc ? `<div class="wv-sheetdesc">${esc(it.desc)}</div>` : '';
    const act = src === 'equip'
        ? `<button type="button" class="wv-btn" data-wv-act="unequip" data-name="${esc(it.name)}">卸下</button>`
        : src === 'skill'
            ? ''
            : `<button type="button" class="wv-btn" data-wv-act="equip" data-name="${esc(it.name)}">装备</button>
               <button type="button" class="wv-btn ghost" data-wv-act="use" data-name="${esc(it.name)}">使用</button>`;
    return `<div class="wv-sheetmask" data-wv-close="1"></div>
      <div class="wv-sheet">
        <div class="wv-sheethd">${qChip(it.quality)}<b>${esc(it.name)}</b><span class="wv-x" data-wv-close="1">✕</span></div>
        <div class="wv-sheetbd">
          <div class="wv-sheetmeta">${esc([it.type || '物品', (it.slot && SLOT_LABEL[it.slot] && SLOT_LABEL[it.slot] !== it.type) ? SLOT_LABEL[it.slot] : '', src === 'equip' ? '已装备' : ''].filter(Boolean).join(' · '))}</div>
          ${tags ? `<div class="wv-tags">${tags}</div>` : ''}
          ${desc}
          ${protoBlock(it)}
        </div>
        ${act ? `<div class="wv-sheetft">${act}</div>` : ''}
      </div>`;
}

/* ---------------------------------------------------------------- 渲染 */

function bodyHtml() {
    const s = snap();
    const sh = sheet();
    return headHtml(s, sh) + slotsHtml(s, sh) + attrPanelHtml(sh) + invHtml(s) + skillHtml(s);
}

function paint() {
    if (!host) return;
    host.innerHTML = `<div class="wv-root">${bodyHtml()}</div>${sheetItem ? sheetHtml(sheetItem.it, sheetItem.src) : ''}`;
}

function act(kind, name) {
    try {
        const r = ctx?.items?.act?.({ kind, name, times: 1 });
        if (r && r.ok === false) toast(r.summary || '操作失败', 'warn');
        else if (r && r.summary) toast(r.summary, 'ok');
    } catch (e) { toast('操作失败：' + (e && e.message || e), 'warn'); }
    snapCache = null;
    sheetCache = null;
    sheetItem = null;
    paint();
}

/* ---------------------------------------------------------------- 事件 */

function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;

    if (t.closest('[data-wv-close]')) { sheetItem = null; paint(); return; }

    const chip = t.closest('[data-wv-filter]');
    if (chip) { filter = chip.getAttribute('data-wv-filter'); paint(); return; }

    const btn = t.closest('[data-wv-act]');
    if (btn) { act(btn.getAttribute('data-wv-act'), btn.getAttribute('data-name')); return; }

    const open = t.closest('[data-wv-open]');
    if (open) {
        const name = open.getAttribute('data-wv-open');
        const src = open.getAttribute('data-wv-src') || 'inv';
        const it = findItem(name, src);
        if (it) { sheetItem = { it, src }; paint(); }
    }
}

/* ---------------------------------------------------------------- 导出 */

export function renderCharacter(c, hostEl) {
    ctx = c;
    host = hostEl;
    snapCache = null;
    sheetCache = null;
    if (host && !host.__wvBound) {
        host.addEventListener('click', onClick);
        host.__wvBound = true;
    }
    paint();
}

export function refreshCharacter(c) {
    if (c) ctx = c;
    snapCache = null;
    sheetCache = null;
    paint();
}

/** 兼容旧接口：新结构没有子 tab，切到角色页即整页。 */
export function showCharacterTab() { paint(); }

export function teardownCharacter() {
    if (host && host.__wvBound) {
        host.removeEventListener('click', onClick);
        host.__wvBound = false;
    }
    host = ctx = null;
    snapCache = null;
    sheetCache = null;
    sheetItem = null;
    filter = '全部';
}

/** 给测试用：给定 ctx 直接产出 HTML。 */
export function renderToHTML(c, view, opts) {
    const saved = { ctx, host, snapCache, sheetCache, filter };
    ctx = c; host = null; snapCache = null; sheetCache = null;
    const html = `<div class="wv-root">${bodyHtml()}</div>`;
    ctx = saved.ctx; host = saved.host; snapCache = saved.snapCache;
    sheetCache = saved.sheetCache; filter = saved.filter;
    return html;
}

export { sheetHtml as sheetHTML };

export default { renderCharacter, refreshCharacter, showCharacterTab, teardownCharacter };
