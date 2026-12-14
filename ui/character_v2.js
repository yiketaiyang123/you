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

import { importFromSnapshot, SLOT_DEFS, isEquippableSlot } from '../src/character-sheet.js';

/* 插件记录的槽位只有大类（weapon/armor/trinket/other），分成细分槽会出现
   一堆永远空的格子。这里按大类显示，槽名用中文。 */
const SLOT_ORDER = [
    ['weapon', '武器'],
    ['armor', '防具'],
    ['trinket', '饰品'],
    ['other', '衣物 · 护符'],
];
const SLOT_LABEL = SLOT_ORDER.reduce((m, [k, v]) => (m[k] = v, m), {});
const CATS = ['全部', '武器', '防具', '饰品', '消耗', '材料', '杂物'];

let ctx = null, host = null, snapCache = null, sheetCache = null;
let filter = '全部';
let tab = 'item';
let skillFilter = '全部';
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
        const s = snap();
        // 影子状态可能是旧聊天/旧版本留下的空壳；显示层必须先用当前 MVU 快照重算，
        // 否则会出现「物品栏是 3 件，装备栏却是 0 件」「五维还是升级前的旧值」。
        let cached = null;
        try { cached = ctx?.characterSheet?.get?.() || null; } catch (_) { cached = null; }
        if (s) {
            const fresh = importFromSnapshot(s, { scope: ctx?.scope || '' });
            if (cached) {
                fresh.temporary = Array.isArray(cached.temporary) ? cached.temporary : [];
                fresh.craft = cached.craft || fresh.craft;
            }
            sheetCache = fresh;
        } else {
            sheetCache = cached || importFromSnapshot({}, { scope: ctx?.scope || '' });
        }
    }
    return sheetCache;
}

/** 玩家在酒馆里的名字（name1），不是卡里角色层的键名「主角」。 */
function playerName() {
    try {
        const c = ctx?.getCtx?.() || {};
        return String(c.name1 || c.user_name || c.persona?.name || c.playerName || '').trim();
    } catch (_) { return ''; }
}

/* ---------------------------------------------------------------- 品质 */

const Q_COLOR = {
    普通: '#9a9187', 优良: '#6e9e5a', 稀有: '#4a80b8',
    史诗: '#8c5fb0', 传说: '#c9852f', 神话: '#e3c46a', 唯一: '#e05a6a',
};
function qColor(q) { return Q_COLOR[String(q || '普通')] || Q_COLOR['普通']; }
function qRgb(q) {
    const hex = String(qColor(q)).replace('#', '');
    const n = hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex;
    const r = parseInt(n.slice(0, 2), 16), g = parseInt(n.slice(2, 4), 16), b = parseInt(n.slice(4, 6), 16);
    return isFinite(r) && isFinite(g) && isFinite(b) ? `${r},${g},${b}` : '201,162,39';
}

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
    const name = String(playerName() || (id && id.name) || '');
    const initial = name === '主角' ? '你' : (name.slice(0, 1) || '你');
    const src = String((id && id.portrait) || '');
    // 只接受本地 data:image；远程图不在这里加载，避免角色卡带外部请求。
    if (/^data:image\//i.test(src)) {
        return `<div class="wv-portrait"><img src="${esc(src)}" alt=""></div>`;
    }
    return `<div class="wv-portrait" aria-hidden="true"><span>${esc(initial)}</span></div>`;
}

/** 装备区中栏：有立绘就显示，没有就用主题色剪影（不是第二个头像）。 */
function dollArtHtml(id) {
    const src = String((id && id.portrait) || '');
    if (/^data:image\//i.test(src)) {
        return `<img class="wv-doll-img" src="${esc(src)}" alt="">`;
    }
    return `<svg class="wv-doll-svg" viewBox="0 0 100 132" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
        <ellipse cx="50" cy="20" rx="13" ry="15"></ellipse>
        <path d="M50 36c-14 0-19 10-20 22l-4 44 3 22h13l5-38 3 16 3-16 5 38h13l3-22-4-44c-1-12-6-22-20-22z"></path>
        <path d="M31 58c-6 10-9 26-8 44" fill="none"></path>
        <path d="M69 58c6 10 9 26 8 44" fill="none"></path>
    </svg>`;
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
    const generic = /^(你|主角|玩家|冒险者)$/.test(String(id.name || ''));
    const shownName = playerName() || (!generic && id.name) || '旅者';
    return `<div class="wv-hero">
        ${portraitHtml(id)}
        <div class="wv-hero-main">
            <div class="wv-hero-top">
                <span class="wv-name">${esc(shownName)}</span>
                <span class="wv-race">${esc(id.race || '旅者')}</span>
            </div>
            <div class="wv-sub">生命层级 ${esc(id.tier || '未分层')} · Lv.${esc(num(id.level, 1))}</div>
            ${tags.length ? `<div class="wv-idtags">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
            <div class="wv-bars">${bar('hp', 'hp')}${bar('mp', 'mp')}${bar('sp', 'sp')}</div>
            ${meta ? `<div class="wv-hero-meta">${esc(meta)}</div>` : ''}
        </div>
    </div>`;
}

/** 原型属性面板：五维 → 五维检定 → 战斗修正 → 攻防/生产 → 状态效果。 */
function attrPanelHtml(sh) {
    if (!sh) return '';
    const attrs = sh.attrs || {};
    const names = Object.keys(attrs);
    const checks = sh.derived && sh.derived.checks || {};
    const combat = sh.derived && sh.derived.combat || {};
    const d = sh.derived || {};
    const effects = sh.effects || [];
    if (!names.length && !effects.length && !d.atk && !d.def) return '';

    const five = names.map(n => `<div class="wv-five-cell"><span>${esc(n)}</span><b>${esc(num(attrs[n]))}</b></div>`).join('');
    const checkChips = names.map(n => `<span class="wv-chk">${esc(n)}检定 ${esc(num(checks[n]))}</span>`).join('');
    const combatCells = [
        ['命中', combat.hit], ['闪避', combat.eva], ['先攻', combat.init], ['抵抗', combat.resist],
    ].map(([k, v]) => `<div class="wv-cell"><span>${esc(k)}</span><b>${esc(num(v))}</b></div>`).join('');
    const adCells = [
        ['攻击', d.atk], ['防御', d.def],
    ].map(([k, v]) => `<div class="wv-cell"><span>${esc(k)}</span><b>${esc(num(v))}</b></div>`).join('');
    const effectChips = effects.length
        ? effects.map(e => `<span class="wv-chk">${esc(e.name || e)}${e.stacks > 1 ? ' ×' + e.stacks : ''}${e.remain ? ' · ' + esc(e.remain) : ''}</span>`).join('')
        : '<span class="wv-chk empty">无</span>';

    return `<div class="wv-sec wv-attr-panel">
        <div class="wv-sh"><b>属性面板</b><span>${esc(num(d.attrPoints))} 点可用</span></div>
        ${five ? `<div class="wv-five">${five}</div>` : ''}
        <div class="wv-ckhd">五维检定</div><div class="wv-checkgrid">${checkChips || '<span class="wv-chk empty">无</span>'}</div>
        <div class="wv-ckhd">战斗修正</div><div class="wv-cells">${combatCells}</div>
        <div class="wv-ckhd">攻防</div><div class="wv-cells">${adCells}</div>
        <div class="wv-ckhd">生产检定</div><div class="wv-checkgrid"><span class="wv-chk">生产检定 ${esc(num(d.craftChecks))}</span></div>
        <div class="wv-ckhd">状态效果 <span class="wv-ckcount">${effects.length}</span></div>
        <div class="wv-checkgrid">${effectChips}</div>
    </div>`;
}

/* ---------------------------------------------------------------- 装备槽 */

function eqSlotHtml(def, it, extra) {
    const cls = 'wv-eq' + (it ? ' has' : ' empty') + (extra ? ' ' + extra : '');
    if (!it) {
        return `<div class="${cls}"><span class="wv-eq-l">${esc(def.label)}</span><span class="wv-eq-g">+</span></div>`;
    }
    return `<div class="${cls}" data-wv-open="${esc(it.name)}" data-wv-src="equip"
        title="${esc(it.name)}" style="--qc:${qColor(it.quality)}">
        <span class="wv-eq-l">${esc(def.label)}</span>
        <span class="wv-eq-g">${esc(String(it.name || '?').slice(0, 1))}</span>
    </div>`;
}

function slotsHtml(s, sh) {
    const eq = (sh && sh.equipment) || { slots: {}, list: [] };
    const slots = eq.slots || {};
    const id = (sh && sh.identity) || {};
    const defs = SLOT_DEFS.reduce((m, x) => (m[x.key] = x, m), {});
    const col = (keys) => keys.map(k => eqSlotHtml(defs[k] || { key: k, label: k }, (slots[k] || [])[0])).join('');
    const left = col(['head', 'hands', 'body', 'legs', 'feet']);
    const right = col(['neck', 'ring', 'waist', 'other']);
    const total = (eq.list || []).length;
    return `<div class="wv-sec"><div class="wv-sh"><b>装备</b><span>${total} 件</span></div>
        <div class="wv-equip">
            <div class="wv-eqcol">${left}</div>
            <div class="wv-doll">
                <span class="wv-doll-tag">立绘</span>
                <div class="wv-doll-art">${dollArtHtml(id)}</div>
                <div class="wv-doll-wep">
                    ${eqSlotHtml(defs.main, (slots.main || [])[0], 'wv-eq-main')}
                    ${eqSlotHtml(defs.off, (slots.off || [])[0], 'wv-eq-off')}
                </div>
            </div>
            <div class="wv-eqcol">${right}</div>
        </div>
    </div>`;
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
    if (core[0]) return String(core[0]).replace(/[［］]/g, '');
    // 消耗品/材料通常没有基础值，行内给一句描述，别只剩一个「—」。
    const text = String(it.desc || it.effectText || '').replace(/\s+/g, ' ').trim();
    return text ? (text.length > 28 ? text.slice(0, 28) + '…' : text) : '';
}

function canEquip(it) {
    return !!(it && isEquippableSlot(it.slot));
}
function canUse(it) {
    return !!(it && it.slot === 'consumable');
}

function row(it, src, badge) {
    const tags = (it.tags || []).slice(0, 3).join(' · ');
    const br = brief(it);
    // 卡里标签本身就写着「攻击: 160」时，别再拼一遍「攻击 160」。
    // 归一化掉冒号/空格再比，否则“攻击: 160”和“攻击 160”永远对不上。
    const norm = (x) => String(x || '').replace(/[\s:：［］\[\]]/g, '');
    const protoCore = (it.proto && it.proto.core) || [];
    const dupCore = !!br && protoCore.some(x => norm(x).indexOf(norm(br)) >= 0);
    const dup = dupCore || (!!br && (it.tags || []).some(t => norm(t).indexOf(norm(br)) >= 0));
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

/* 原型：物品栏 = 物品 / 技能两个页签；物品页先持有物，再分类 + 列表。 */

function holdRows(sh) {
    const other = (sh && sh.equipment && sh.equipment.slots && sh.equipment.slots.other) || [];
    const rows = other.length ? other.slice(0, 5).map(it => {
        const tags = (it.tags || []).slice(0, 2).join(' · ');
        return `<div class="wv-holdrow" data-wv-open="${esc(it.name)}" data-wv-src="equip" style="--qc:${qColor(it.quality)}">
            <span class="wv-hdot"></span>
            <span class="wv-hmain"><b>${esc(it.name)}</b><small>${esc(tags || it.type || '物品')}</small></span>
            <span class="wv-hty">${esc(it.type || '物品')}</span>
        </div>`;
    }).join('') : '<div class="wv-empty">没有持有物</div>';
    return `<div class="wv-ckhd">持有物 <span class="wv-ckcount">${other.length} / 5</span></div>
        <div class="wv-holdlist">${rows}</div>`;
}

function itemPaneHtml(s, sh) {
    if (!s) return '';
    // 物品 = 背包 + 已装备；卡偶尔把消耗品写进「装备」，显示上归回背包，
    // 既不能标「已装备」，也不能给它装备按钮。
    const equipRows = (s.equip || []).map(it => canEquip(it)
        ? { it, src: 'equip', badge: '已装备' }
        : { it, src: 'bag', badge: '' });
    const list = (s.bag || []).map(it => ({ it, src: 'bag', badge: '' })).concat(equipRows);
    const catOf = (it) => (it.slot === 'weapon' ? '武器'
        : it.slot === 'armor' ? '防具'
        : (it.slot === 'trinket' || it.slot === 'accessory') ? '饰品'
        : it.slot === 'consumable' ? '消耗'
        : it.slot === 'material' ? '材料' : '杂物');
    const chips = CATS.map(c => {
        const n = c === '全部' ? list.length : list.filter(x => catOf(x.it) === c).length;
        return `<button type="button" class="wv-chip ${filter === c ? 'on' : ''}" data-wv-filter="${esc(c)}">${esc(c)} ${n}</button>`;
    }).join('');
    const shown = list.filter(x => filter === '全部' || catOf(x.it) === filter);
    return `${holdRows(sh)}
        <div class="wv-chips">${chips}</div>
        <div class="wv-invlist">${shown.length ? shown.map(x => row(x.it, x.src, x.badge)).join('') : '<div class="wv-empty">没有符合条件的物品</div>'}</div>`;
}

function schoolOf(it) {
    const t = (it.tags || []).join(' ');
    const m = t.match(/力量|敏捷|体质|智力|精神|根骨|悟性|神识|气运|感知/);
    return m ? m[0] : '—';
}

function skillKind(it) {
    const t = [(it.tags || []).join(' '), it.type || ''].join(' ');
    if (/被动/.test(t)) return '被动';
    if (/攻击|伤害|攻击技/.test(t)) return '攻击';
    return '动作';
}

function skillKindKey(it) {
    const k = skillKind(it);
    return k === '攻击' ? 'atk' : k === '被动' ? 'psv' : 'act';
}

function skillCost(it) {
    const raw = [it.desc, it.effectText, (it.tags || []).join(' '), JSON.stringify(it.fields || {})].join(' ');
    let value = it.base && it.base.cost != null ? it.base.cost : null;
    if (value == null || !isFinite(Number(value))) {
        const m = raw.match(/(?:消耗|耗费|需要)\s*([0-9]+(?:\.[0-9]+)?)/);
        value = m ? m[1] : null;
    }
    if (value == null) return { value: '∞', unit: '—' };
    const res = raw.match(/(MP|SP|法力|魔力|体力)/i);
    let unit = res ? res[1].toUpperCase() : '消耗';
    if (!res && /次.*(?:攻击|行动)/.test(raw)) unit = '行动';
    return { value: String(value), unit };
}

function skillCd(it) {
    const raw = [it.desc, it.effectText, (it.tags || []).join(' '), JSON.stringify(it.fields || {})].join(' ');
    const m = raw.match(/(?:CD|冷却)\s*[:：]?\s*(\d+)/i);
    return m ? Number(m[1]) : 0;
}

function skillPower(it) {
    if (it.base && it.base.power != null && isFinite(Number(it.base.power))) return Number(it.base.power);
    const raw = [it.desc, it.effectText, (it.tags || []).join(' ')].join(' ');
    const m = raw.match(/威力\s*[:：]?\s*(\d+)/);
    return m ? Number(m[1]) : null;
}

function skillAttrChar(it) {
    const map = { 力量: '力', 敏捷: '敏', 体质: '体', 智力: '智', 精神: '精', 根骨: '根', 悟性: '悟', 神识: '识', 气运: '运', 感知: '感' };
    const school = schoolOf(it);
    if (map[school]) return map[school];
    if (school && school !== '—') return school.charAt(0);
    return String(it.name || '技').slice(0, 1);
}

function skillDesc(it) {
    const desc = String(it.desc || '').replace(/\s+/g, ' ').trim();
    if (desc) return desc;
    const eff = String(it.effectText || '').replace(/\s+/g, ' ').trim();
    if (eff) return eff;
    const line = String(((it.proto && it.proto.lines) || [])[0] || '').replace(/\s+/g, ' ').trim();
    return line || '—';
}

/** 技能牌：对齐 battle_v7 的 .v7c（竖版 / 品质光边 / 资源 / 类型 / 属性印 / 效果 / 底栏）。 */
function skillCardHtml(it) {
    const kind = skillKind(it);
    const kindKey = skillKindKey(it);
    const cost = skillCost(it);
    const power = skillPower(it);
    const cd = skillCd(it);
    const foot = power != null ? '威力 ' + power : (cd ? 'CD ' + cd : '即时');
    return `<button type="button" class="wv-skcard${it.quality === '神话' ? ' hi' : ''}"
        data-wv-open="${esc(it.name)}" data-wv-src="skill"
        title="${esc(it.name)}" aria-label="${esc(it.name)}，${esc(kind)}，${esc(it.quality || '普通')}"
        style="--qc:${qColor(it.quality)};--qcrgb:${qRgb(it.quality)}">
        <span class="wv-sk-cost"><b>${esc(cost.value)}</b>${esc(cost.unit)}</span>
        <span class="wv-sk-type ${kindKey}">${esc(kind)}</span>
        ${cd ? `<span class="wv-sk-cd">CD ${esc(cd)}</span>` : ''}
        <span class="wv-sk-sig">${esc(skillAttrChar(it))}</span>
        <b class="wv-sk-nm">${esc(it.name)}</b>
        <span class="wv-sk-desc">${esc(skillDesc(it))}</span>
        <span class="wv-sk-ft"><em>${esc(it.quality || '普通')}</em><i>${esc(foot)}</i></span>
    </button>`;
}

function skillPaneHtml(s) {
    const list = (s && s.skills) || [];
    const cats = ['全部', '攻击', '动作', '被动'];
    const chips = cats.map(c => {
        const n = c === '全部' ? list.length : list.filter(x => skillKind(x) === c).length;
        return `<button type="button" class="wv-chip ${skillFilter === c ? 'on' : ''}" data-wv-skillfilter="${esc(c)}">${esc(c)} ${n}</button>`;
    }).join('');
    const shown = list.filter(x => skillFilter === '全部' || skillKind(x) === skillFilter);
    const cards = shown.map(skillCardHtml).join('');
    return `<div class="wv-chips">${chips}</div>
        <div class="wv-skillgrid">${shown.length ? cards : '<div class="wv-empty">没有符合条件的技能</div>'}</div>`;
}

function inventoryHtml(s, sh) {
    if (!s) return '';
    const isItem = tab !== 'skill';
    return `<div class="wv-sec wv-bagcard">
        <div class="wv-sh"><b>物品栏</b><span>${isItem ? ((s.bag || []).length + (s.equip || []).length) + ' 件物品' : ((s.skills || []).length + ' 个技能')}</span></div>
        <div class="wv-seg">
            <button type="button" class="${isItem ? 'on' : ''}" data-wv-tab="item">物品</button>
            <button type="button" class="${!isItem ? 'on' : ''}" data-wv-tab="skill">技能</button>
        </div>
        ${isItem ? itemPaneHtml(s, sh) : skillPaneHtml(s)}
    </div>`;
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
            : canEquip(it)
                ? `<button type="button" class="wv-btn" data-wv-act="equip" data-name="${esc(it.name)}">装备</button>`
                : canUse(it)
                    ? `<button type="button" class="wv-btn" data-wv-act="use" data-name="${esc(it.name)}">使用</button>`
                    : '';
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
    return headHtml(s, sh) + slotsHtml(s, sh) + attrPanelHtml(sh) + inventoryHtml(s, sh);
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

    const tabBtn = t.closest('[data-wv-tab]');
    if (tabBtn) { tab = tabBtn.getAttribute('data-wv-tab') === 'skill' ? 'skill' : 'item'; sheetItem = null; paint(); return; }

    const skf = t.closest('[data-wv-skillfilter]');
    if (skf) { skillFilter = skf.getAttribute('data-wv-skillfilter') || '全部'; paint(); return; }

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
    tab = 'item';
    skillFilter = '全部';
}

/** 给测试用：给定 ctx 直接产出 HTML。 */
export function renderToHTML(c, view, opts) {
    const saved = { ctx, host, snapCache, sheetCache, filter, tab, skillFilter };
    ctx = c; host = null; snapCache = null; sheetCache = null;
    tab = (opts && opts.tab === 'skill') ? 'skill' : 'item';
    skillFilter = '全部';
    const html = `<div class="wv-root">${bodyHtml()}</div>`;
    ctx = saved.ctx; host = saved.host; snapCache = saved.snapCache;
    sheetCache = saved.sheetCache; filter = saved.filter;
    tab = saved.tab; skillFilter = saved.skillFilter;
    return html;
}

export { sheetHtml as sheetHTML };

export default { renderCharacter, refreshCharacter, showCharacterTab, teardownCharacter };
