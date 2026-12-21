/**
 * ui/star_card_view.js
 * 正式共享星纹的纯渲染出口：
 *   - faceHtml(card, {selected, disabled, reason})  卡面（沿用 ui/battle_runes.js）
 *   - briefHtml(card)                               简明右框 / 角色梗概
 *   - detailHtml(card)                              完整星纹数值链
 *   - faceButtonHtml(card, opts)                    带稳定 data-star-id 的牌面按钮
 *   - updateCardButton / findCardButton / updateCardButtons  按稳定 id 更新选中/可用态
 *
 * 所有不可信文本（技能名、描述、效果行、标签、错误信息）都先转义；
 * 不读取演示 STARCARDS / use，不使用标题或数组下标定位。
 * 视图只消费 StarCard 模型，不写状态、不调引擎、不碰全局 DOM。
 */
import { runes, crest, strip, inscription } from './battle_runes.js';
import {
    ROMAN,
    TARGET_LABEL,
    TYPE_DEFS,
} from './star_card_model.js';

const HTML_ESCAPES = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

const ATTR_LABEL = {
    str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神', per: '精神',
};
const MOD_LABEL = {
    init: '先攻', eva: '闪避', hit: '命中', resist: '抵抗', atk: '攻击', def: '防御', armor: '护甲',
};

export function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] || ch);
}

export function escapeAttr(value) {
    return escapeHtml(value).replace(/[`\u0000-\u001f\u007f]/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function fmtInt(value, fallback = '—') {
    if (value == null || value === '') return fallback;
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return String(Math.round(n));
}

function fmtValue(value, fallback = '') {
    if (value == null || value === '') return fallback;
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return String(Math.round(n * 100) / 100);
}

function safeTypeDef(card) {
    const slot = card && TYPE_DEFS[card.slot] ? card.slot : 'unknown';
    return TYPE_DEFS[slot];
}

function typeLabelOf(card) {
    return (card && card.typeLabel) || safeTypeDef(card).label;
}

function typeCnOf(card) {
    return (card && card.typeCn) || safeTypeDef(card).cn;
}

function spacedTypeLabel(card) {
    return String(typeLabelOf(card)).split('').join(' ');
}

function targetTextOf(card) {
    if (!card) return '—';
    if (!card.targetMode) return card.targetText || '—';
    return TARGET_LABEL[card.targetMode] || card.targetText || card.targetMode;
}

function isActiveSlot(card) {
    return card && (card.slot === 'attack' || card.slot === 'action');
}

/** 真实消耗：只读 card.cost.mp/sp 与 cd/uses，不编造、不把缺失写成免费。 */
export function formatCost(card) {
    if (!card) return '—';
    const slot = card.slot;
    const kindWord = slot === 'attack' ? '攻击' : slot === 'action' ? '动作' : '';
    if (!kindWord) return '—';
    const cost = card.cost && typeof card.cost === 'object' ? card.cost : {};
    const parts = [];
    const mp = Number(cost.mp);
    const sp = Number(cost.sp);
    if (Number.isFinite(mp) && mp > 0) parts.push(`${fmtInt(mp)} MP`);
    if (Number.isFinite(sp) && sp > 0) parts.push(`${fmtInt(sp)} SP`);
    const body = parts.length ? parts.join(' / ') : '—';
    const extras = [];
    if (Number(card.cd) > 0) extras.push(`CD ${fmtInt(card.cd)}`);
    if (Number(card.uses) > 0) extras.push(`限 ${fmtInt(card.uses)} 次`);
    return `［${kindWord}：${body}］${extras.length ? ' · ' + extras.join(' · ') : ''}`;
}

/** 卡牌 aria-label：即使字段缺失也给出完整可读说明。 */
export function starCardAriaLabel(card) {
    if (!card || typeof card !== 'object') return '没有可展示的技能卡';
    const bits = [typeCnOf(card), card.name || '未命名技能', `品质 ${card.quality || '未知'}`];
    if (isActiveSlot(card)) bits.push(`消耗 ${formatCost(card)}`);
    if (card.targetMode) bits.push(`目标 ${targetTextOf(card)}`);
    if (card.elementText) bits.push(`元素 ${card.elementText}`);
    else if (card.elementError) bits.push(`元素组合未识别 ${card.elementError}`);
    else if (card.legacy) bits.push('旧卡，未声明元素');
    if (card.slot === 'attack') bits.push(`威力 ${card.power > 0 ? fmtInt(card.power) : '未知'}`);
    if (card.basicAffix && !card.basicAffix.error) {
        bits.push(`基础词条 ${ROMAN[card.basicAffix.lv] || card.basicAffix.lv}${card.basicAffix.name}`);
    }
    if (card.degraded && Array.isArray(card.degradeNotes) && card.degradeNotes.length) {
        bits.push(`降级：${card.degradeNotes.join('；')}`);
    }
    return bits.join('，');
}

/* ------------------------------ 卡面 ------------------------------ */

function faceWarnText(card) {
    if (!card) return '';
    if (card.elementError) return '元素未识别';
    if (card.slot === 'production') return '';
    if (card.legacy) return '旧卡';
    if (card.degraded) return '信息不全';
    return '';
}

/**
 * 星纹卡面。沿用已定 Kicker（ATTACK / ACTION）、章纹（crest）、元素条（strip）与铭文。
 * 只有真实 resolved.valid 才调用 runes()；旧卡 / 解析失败不画章纹、不伪装有效。
 */
export function faceHtml(card, options = {}) {
    if (!card || typeof card !== 'object') {
        return '<span class="star-card star-card--degraded star-card--unknown" data-star-slot="unknown" style="--rune:#f2cf81">'
            + '<small class="sc-kicker">◇　S K I L L　◇</small>'
            + '<span class="sc-crest sc-crest--empty" aria-hidden="true"><span class="sc-empty-mark">?</span></span>'
            + '<span class="sc-name">没有技能卡</span>'
            + '<small class="sc-warn">无数据</small>'
            + '</span>';
    }
    let rs = [];
    if (card.elementValid && card.resolved && card.resolved.valid !== false) {
        try { rs = runes(card); } catch (_) { rs = []; }
    }
    const name = String(card.name || '未命名技能');
    const nameClass = name.length > 10 ? ' long xlong' : (name.length > 6 ? ' long' : '');
    const rune = rs[0] && rs[0].color ? rs[0].color : '#f2cf81';
    const slot = card.slot || 'unknown';
    const warn = faceWarnText(card);
    const crestHtml = rs.length
        ? `<span class="sc-crest">${crest(rs)}</span>`
        : `<span class="sc-crest sc-crest--empty" aria-hidden="true"><span class="sc-empty-mark">${warn ? '◇' : '·'}</span></span>`;
    const bottomHtml = rs.length
        ? `<span class="vr-strip sc-strip" data-n="${rs.length}">${strip(rs)}</span>`
            + `<small class="sc-insc">${escapeHtml(inscription(rs))}</small>`
        : (warn
            ? `<small class="sc-warn">${escapeHtml(warn)}</small>`
            : `<small class="sc-insc">${escapeHtml(typeCnOf(card))}</small>`);
    const classList = [
        'star-card',
        `star-card--${slot}`,
        card.degraded ? 'star-card--degraded' : '',
    ].filter(Boolean).join(' ');
    const selected = !!options.selected;
    const disabled = !!options.disabled;
    return `<span class="${classList}" data-n="${rs.length}" data-star-slot="${escapeAttr(slot)}" style="--rune:${escapeAttr(rune)}"${selected ? ' data-selected="true"' : ''}${disabled ? ' data-disabled="true"' : ''}>`
        + `<small class="sc-kicker">◇　${escapeHtml(spacedTypeLabel(card))}　◇</small>`
        + crestHtml
        + `<span class="sc-name${nameClass}">${escapeHtml(name)}</span>`
        + bottomHtml
        + '</span>';
}

/* ------------------------------ 简明右框 ------------------------------ */

function comboLineOf(card) {
    if (!card) return '—';
    if (card.resolved && card.resolved.valid === false) return '元素组合未识别';
    if (!card.resolved || !card.resolved.valid) return '—';
    const names = (Array.isArray(card.resolved.effectChain) ? card.resolved.effectChain : [])
        .map((entry) => entry && entry.name).filter(Boolean);
    return names.length ? names.join(' → ') : '—';
}

function elementLineOf(card) {
    if (!card) return '—';
    if (card.elementError) return `元素组合未识别：${card.elementError}`;
    if (card.elementText) return card.elementText;
    if (card.slot === 'production') return '—';
    if (card.legacy) return '旧卡：未声明元素';
    return '—';
}

function tagsLineHtml(card) {
    const tokens = [];
    const attr = card.attribute || '—';
    tokens.push(`［${escapeHtml(attr)}］`);
    if (card.slot === 'attack' || card.slot === 'action' || card.slot === 'item') {
        tokens.push(`［${escapeHtml(targetTextOf(card))}］`);
        tokens.push(`［核心功能：${escapeHtml(card.coreFunction || '—')}］`);
    }
    if (card.slot === 'attack') {
        tokens.push(`［威力：${card.power > 0 ? escapeHtml(fmtInt(card.power)) : '—'}］`);
    }
    if (Array.isArray(card.characteristicTags) && card.characteristicTags.length) {
        tokens.push(`［特性：${escapeHtml(card.characteristicTags.join('、'))}］`);
    }
    return tokens.join('');
}

function basicAffixPlain(card) {
    const affix = card && card.basicAffix;
    if (!affix) return '';
    if (affix.error) return `基础词条解析失败：${affix.error}`;
    const lv = ROMAN[affix.lv] || String(affix.lv ?? '');
    const value = affix.value != null && Number.isFinite(Number(affix.value))
        ? `（${fmtInt(affix.value)}）` : '';
    return `基础词条：［${lv}${affix.name || ''}］${value}`;
}

function briefEffectPlain(card) {
    const slot = card.slot;
    const lines = Array.isArray(card.effectLines) ? card.effectLines : [];
    if (slot === 'attack') {
        return lines.length ? lines[0] : '';
    }
    if (slot === 'action') {
        const affix = basicAffixPlain(card);
        if (affix) return affix;
        return lines.length ? lines[0] : '';
    }
    if (slot === 'passive') {
        return lines.length ? lines.join('；') : '';
    }
    if (slot === 'item') {
        if (lines.length) return lines.join('；');
        const bits = [];
        if (Number(card.heal) > 0) bits.push(`回复 ${fmtInt(card.heal)}`);
        if (Number(card.shield) > 0) bits.push(`护盾 ${fmtInt(card.shield)}`);
        return bits.join('，');
    }
    if (slot === 'production') return '';
    return lines.length ? lines[0] : '';
}

function degradeHtml(card) {
    const notes = Array.isArray(card.degradeNotes) ? card.degradeNotes.filter(Boolean) : [];
    if (!notes.length) return '';
    return `<p class="brief-degraded">降级与未提供字段：${escapeHtml(notes.join('；'))}</p>`;
}

/** 简明右框 / 角色梗概：只列关键信息，不铺完整数值链。 */
export function briefHtml(card, options = {}) {
    if (!card || typeof card !== 'object') {
        return '<div class="brief-skill brief-empty">没有可展示的技能卡。</div>';
    }
    const name = card.name || '未命名技能';
    const quality = card.quality || '—';
    const typeBrief = card.typeBrief || card.typeRaw || (card.active ? '主动' : '—');
    const rankLine = card.rank
        ? `<p class="brief-line brief-rank"><span class="bk">位格：</span><span class="bv">${escapeHtml(card.rank)}${card.domainName ? `（${escapeHtml(card.domainName)}）` : ''}</span></p>`
        : '';
    const effectLine = briefEffectPlain(card);
    return `<div class="brief-skill" data-star-id="${escapeAttr(card.id || '')}" data-star-slot="${escapeAttr(card.slot || 'unknown')}">`
        + `<h3 class="brief-name">${escapeHtml(name)}</h3>`
        + `<p class="brief-line"><span class="bk">品质：</span><span class="bv">${escapeHtml(quality)}</span></p>`
        + `<p class="brief-line"><span class="bk">类型：</span><span class="bv">${escapeHtml(typeBrief || '—')}</span></p>`
        + `<p class="brief-line"><span class="bk">消耗：</span><span class="bv">${escapeHtml(formatCost(card))}</span></p>`
        + `<p class="brief-line"><span class="bk">标签：</span><span class="bv">${tagsLineHtml(card)}</span></p>`
        + `<p class="brief-line brief-combo"><span class="bk">组合词条：</span><span class="bv">${escapeHtml(comboLineOf(card))}</span></p>`
        + rankLine
        + '<p class="brief-line"><span class="bk">效果：</span></p>'
        + `<p class="brief-effect">${escapeHtml(effectLine || '—')}</p>`
        + `<p class="brief-line"><span class="bk">元素：</span><span class="bv">${escapeHtml(elementLineOf(card))}</span></p>`
        + `<p class="brief-line"><span class="bk">描述：</span><span class="bv">${escapeHtml(card.desc || '—')}</span></p>`
        + degradeHtml(card)
        + '</div>';
}

/* ------------------------------ 完整星纹数值链 ------------------------------ */

function modsText(mods) {
    if (!mods || typeof mods !== 'object') return '';
    return Object.entries(mods)
        .filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v !== 0)
        .map(([k, v]) => `${MOD_LABEL[k] || k} ${v > 0 ? '+' : ''}${v}`)
        .join(' · ');
}

/** 把一条原子效果按真实字段翻译成文字；只读 op 上实际存在的真实数值。 */
function describeOp(op) {
    if (!op || typeof op !== 'object') return '';
    const b = [];
    if (op.amount != null) {
        if (op.op === 'heal') b.push(fmtInt(op.amount) + ' 点治疗');
        else if (op.op === 'healOverTime') b.push(fmtInt(op.amount) + ' 点/回合');
        else if (op.op === 'shield') b.push(fmtInt(op.amount) + ' 点护盾');
        else if (['damage', 'bounce', 'execute'].includes(op.op)) b.push(fmtInt(op.amount) + ' 点伤害');
        else b.push(fmtInt(op.amount));
    }
    if (op.dotFlat != null) b.push('每回合 ' + fmtInt(op.dotFlat) + ' 点伤害');
    if (op.turns != null) b.push(fmtInt(op.turns) + ' 回合');
    if (op.actions != null) b.push('影响 ' + fmtInt(op.actions) + ' 次行动');
    if (op.healReducePct != null) b.push('受治疗 -' + fmtInt(op.healReducePct) + '%');
    if (op.armorPenPct != null) b.push('护甲穿透 ' + fmtInt(op.armorPenPct) + '%');
    if (op.maxTargets != null) b.push('最多 ' + fmtInt(op.maxTargets) + ' 个目标');
    if (op.count != null) b.push(fmtInt(op.count) + ' 项');
    if (op.capPct != null) b.push('单次上限 ' + fmtInt(op.capPct) + '%');
    if (op.thresholdPct != null) b.push('触发阈值 ' + fmtInt(op.thresholdPct) + '%');
    const mods = modsText(op.mods);
    if (mods) b.push(mods);
    if (op.resistAttr) b.push((ATTR_LABEL[op.resistAttr] || op.resistAttr) + '对抗');
    if (op.zoneSide) b.push(op.zoneSide === 'enemy' ? '敌方区域' : '友方区域');
    if (op.when && op.when !== 'now') b.push(op.when === 'onHit' ? '命中后' : '事件触发');
    if (Array.isArray(op.ops) && op.ops.length) {
        b.push('区域效果：' + op.ops.map((x) => {
            if (!x || typeof x !== 'object') return '';
            return `${x.name || x.id || '效果'}（${describeOp(x)}）`;
        }).filter(Boolean).join('；'));
    }
    return b.join(' · ');
}

function opsHtml(ops, state) {
    if (!Array.isArray(ops) || !ops.length) return '';
    return '<ul class="op-list">' + ops.map((op) => {
        if (!op || typeof op !== 'object') return '';
        const text = describeOp(op);
        return `<li><b>${escapeHtml(op.name || op.id || '效果')}</b><span>${escapeHtml(text || state)}</span></li>`;
    }).join('') + '</ul>';
}

function chainRow(entry) {
    if (!entry || typeof entry !== 'object') return '';
    const nums = entry.numbers && typeof entry.numbers === 'object' ? entry.numbers : {};
    const chips = [];
    if (entry.levelSum != null) chips.push('等级和 ' + fmtInt(entry.levelSum));
    if (nums.budget != null) chips.push('预算 ' + fmtInt(nums.budget));
    const carrier = entry.carrier === 'attack' ? '攻击技能'
        : (entry.carrier === 'action' ? '动作技能' : (entry.carrier ? String(entry.carrier) : ''));
    const meta = [];
    if (entry.trigger) meta.push(`<span>触发：${escapeHtml(entry.trigger)}</span>`);
    if (entry.duration) meta.push(`<span>持续：${escapeHtml(entry.duration)}</span>`);
    if (carrier) meta.push(`<span>${escapeHtml(carrier)}</span>`);
    return '<section class="chain-row">'
        + '<div class="chain-head"><span class="tier">' + escapeHtml(entry.tier || '') + '</span><b>'
        + escapeHtml(entry.name || '元素效果') + '</b><em>' + escapeHtml(chips.join(' · ')) + '</em></div>'
        + (entry.summary ? `<p class="chain-sum">${escapeHtml(entry.summary)}</p>` : '')
        + opsHtml(entry.ops || [], '按技能描述生效')
        + (meta.length ? `<div class="chain-meta">${meta.join('')}</div>` : '')
        + (entry.roll ? `<div class="chain-roll">${escapeHtml(entry.roll)}</div>` : '')
        + '</section>';
}

function elementTokensHtml(card) {
    const list = Array.isArray(card.elements) ? card.elements : [];
    if (!list.length) {
        const text = card.elementError
            ? `元素组合未识别：${card.elementError}`
            : (card.slot === 'production' ? '生产技能不参与战斗元素组合' : (card.legacy ? '旧卡：未声明元素' : '—'));
        return `<span class="dim">${escapeHtml(text)}</span>`;
    }
    let rs = [];
    try {
        rs = card.resolved && card.resolved.valid ? runes(card) : runes({ elements: list });
    } catch (_) { rs = []; }
    return list.map((e, i) => {
        const color = rs[i] && rs[i].color ? rs[i].color : '#b3a892';
        const level = ROMAN[Number(e.level)] || String(e.level ?? '');
        return `<span class="el-token" style="color:${escapeAttr(color)}">${escapeHtml(level)}${escapeHtml(e.key || '')}</span>`;
    }).join('<i class="dot">·</i>');
}

function factsHtml(card, chainLength) {
    const facts = [];
    facts.push(`关联属性 ${escapeHtml(card.attribute || '—')}`);
    facts.push(`等级和 ${card.resolved && card.resolved.valid ? escapeHtml(fmtInt(card.resolved.levelSum)) : '—'}`);
    facts.push(`${escapeHtml(String(chainLength))} 段组合词条`);
    if (card.rank) facts.push(`位格 ${escapeHtml(card.rank)}`);
    if (card.domainName) facts.push(`位格名 ${escapeHtml(card.domainName)}`);
    if (card.slot === 'attack') facts.push(`威力 ${card.power > 0 ? escapeHtml(fmtInt(card.power)) : '—'}`);
    if (Number(card.heal) > 0) facts.push(`治疗 ${escapeHtml(fmtInt(card.heal))}`);
    if (Number(card.shield) > 0) facts.push(`护盾 ${escapeHtml(fmtInt(card.shield))}`);
    if (Number(card.pct) > 0) facts.push(`基础倍率 ${escapeHtml(Math.round(Number(card.pct) * 100) + '%')}`);
    if (Number(card.hits) > 1) facts.push(`段数 ×${escapeHtml(fmtInt(card.hits))}`);
    if (Number(card.range) > 0) facts.push(`范围 ${escapeHtml(fmtInt(card.range))}`);
    facts.push(`消耗 ${escapeHtml(formatCost(card))}`);
    return facts.map((text) => `<span>${text}</span>`).join('');
}

function chainHtml(card) {
    if (card.resolved && card.resolved.valid === false) {
        return `<div class="detail-note warn">元素组合未识别：${escapeHtml(card.resolved.error || card.elementError || '解析失败')}</div>`;
    }
    if (!card.resolved || !card.resolved.valid) {
        if (card.slot === 'production') {
            return '<div class="detail-note">生产技能不参与战斗元素组合。</div>';
        }
        return '<div class="detail-note warn">旧卡：未声明元素组合，不显示组合效果链。</div>';
    }
    const chain = Array.isArray(card.resolved.effectChain) ? card.resolved.effectChain : [];
    if (!chain.length) {
        return `<div class="detail-note">${escapeHtml(card.resolved.summary || '该技能没有组合效果链。')}</div>`;
    }
    return chain.map(chainRow).filter(Boolean).join('');
}

function basicAffixSection(card) {
    const affix = card.basicAffix;
    if (!affix) {
        if (card.slot !== 'action') return '';
        return '<section class="detail-section"><div class="detail-k">基础词条</div>'
            + '<p class="detail-note warn">未读取到动作基础词条</p></section>';
    }
    if (affix.error) {
        return '<section class="detail-section"><div class="detail-k">基础词条</div>'
            + `<p class="detail-note warn">基础词条解析失败：${escapeHtml(affix.error)}</p></section>`;
    }
    const lv = ROMAN[Number(affix.lv)] || String(affix.lv ?? '');
    const value = affix.value != null && Number.isFinite(Number(affix.value))
        ? ` · 数值 ${escapeHtml(fmtInt(affix.value))}` : '';
    return '<section class="detail-section"><div class="detail-k">基础词条</div>'
        + `<div class="detail-desc">［${escapeHtml(lv)}${escapeHtml(affix.name || '')}］${value}</div></section>`;
}

function effectLinesSection(card) {
    const lines = Array.isArray(card.effectLines) ? card.effectLines.filter(Boolean) : [];
    if (!lines.length) return '';
    return '<section class="detail-section"><div class="detail-k">效果字段</div>'
        + '<ul class="detail-lines">' + lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('') + '</ul></section>';
}

function rawTagsSection(card) {
    const tags = Array.isArray(card.tags) ? card.tags.filter(Boolean) : [];
    if (!tags.length) return '';
    return '<section class="detail-section"><div class="detail-k">标签</div>'
        + '<div class="detail-tags">' + tags.map((tag) => `<span class="detail-tag">${escapeHtml(tag)}</span>`).join('') + '</div></section>';
}

function degradeSection(card) {
    const notes = Array.isArray(card.degradeNotes) ? card.degradeNotes.filter(Boolean) : [];
    if (!notes.length) return '';
    return '<section class="detail-section detail-degraded"><div class="detail-k">降级与未提供字段</div>'
        + '<ul class="detail-lines">' + notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('') + '</ul></section>';
}

/** 完整星纹展示：标题、元素构成、事实、完整 effectChain/ops 数值链、基础词条、效果字段、标签、描述与降级说明。 */
export function detailHtml(card, options = {}) {
    if (!card || typeof card !== 'object') {
        return '<div class="detail-empty"><small>星纹数值链</small><p>没有可展示的技能卡。</p></div>';
    }
    const def = safeTypeDef(card);
    const typeLabel = typeLabelOf(card);
    const typeCls = card.typeCls || def.cls;
    const typeCn = typeCnOf(card);
    const quality = card.quality || '—';
    const target = targetTextOf(card);
    const subParts = [quality, card.rank || '', typeCn, target].filter(Boolean);
    const chain = card.resolved && card.resolved.valid && Array.isArray(card.resolved.effectChain)
        ? card.resolved.effectChain : [];
    return `<div class="star-detail-doc" data-star-id="${escapeAttr(card.id || '')}" data-star-slot="${escapeAttr(card.slot || 'unknown')}">`
        + '<div class="sel-top">'
        + `<span class="sel-type ${escapeAttr(typeCls)}">${escapeHtml(typeLabel)}</span>`
        + `<div class="sel-title-wrap"><div class="sel-name">${escapeHtml(card.name || '未命名技能')}</div>`
        + `<div class="sel-sub">${escapeHtml(subParts.join(' · '))}</div></div>`
        + '</div>'
        + `<div class="sel-elements"><span class="sel-k">元素构成</span><div class="el-line">${elementTokensHtml(card)}</div></div>`
        + `<div class="sel-facts">${factsHtml(card, chain.length)}</div>`
        + `<div class="sel-chain">${chainHtml(card)}</div>`
        + basicAffixSection(card)
        + effectLinesSection(card)
        + rawTagsSection(card)
        + `<section class="detail-section"><div class="detail-k">描述</div><p class="detail-desc">${escapeHtml(card.desc || '—')}</p></section>`
        + degradeSection(card)
        + '</div>';
}

/* ------------------------------ 牌面按钮与稳定 ID 状态更新 ------------------------------ */

export function faceButtonHtml(card, options = {}) {
    if (!card || typeof card !== 'object') return '';
    const selected = !!options.selected;
    const disabled = !!options.disabled;
    const reason = options.reason == null ? '' : String(options.reason);
    const surface = options.surface || 'battle';
    const classes = ['star-card-btn', selected ? 'on' : '', disabled ? 'off' : ''].filter(Boolean).join(' ');
    const disabledAttrs = disabled
        ? ` aria-disabled="true" data-star-reason="${escapeAttr(reason || '不可用')}"`
        : '';
    return `<button type="button" class="${classes}" data-star-id="${escapeAttr(card.id || '')}" data-star-slot="${escapeAttr(card.slot || 'unknown')}" data-surface="${escapeAttr(surface)}" aria-pressed="${selected ? 'true' : 'false'}"${disabledAttrs} aria-label="${escapeAttr(starCardAriaLabel(card))}">${faceHtml(card, { selected, disabled })}</button>`;
}

/** 更新一个已有牌面按钮的选中态/资源可用态（不重建 DOM、不依赖下标）。 */
export function updateCardButton(button, state = {}) {
    if (!button || typeof button.setAttribute !== 'function') return false;
    const selected = !!state.selected;
    const disabled = !!state.disabled;
    const reason = state.reason == null ? '' : String(state.reason);
    button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    button.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    if (button.classList && typeof button.classList.toggle === 'function') {
        button.classList.toggle('on', selected);
        button.classList.toggle('off', disabled);
    }
    if (disabled && reason) button.setAttribute('data-star-reason', reason);
    else if (typeof button.removeAttribute === 'function') button.removeAttribute('data-star-reason');
    if (disabled && reason) button.setAttribute('title', `不可用：${reason}`);
    return true;
}

/** 在 root（Document / ShadowRoot / Element）里按稳定 id 找牌面按钮。 */
export function findCardButton(root, id) {
    if (!root || typeof root.querySelectorAll !== 'function' || !id) return null;
    let list;
    try { list = root.querySelectorAll('[data-star-id]'); } catch (_) { return null; }
    for (const el of Array.from(list || [])) {
        if (el && typeof el.getAttribute === 'function' && el.getAttribute('data-star-id') === id) return el;
    }
    return null;
}

/**
 * 按稳定 id 批量刷新选中态与可用态。
 * options: { selectedId, availability: [{id, disabled, reason}] } 或 { selectedId, available: Map }
 */
export function updateCardButtons(root, options = {}) {
    if (!root || typeof root.querySelectorAll !== 'function') return 0;
    const availability = new Map();
    const rawAvailability = options.availability;
    if (Array.isArray(rawAvailability)) {
        for (const item of rawAvailability) {
            if (item && item.id) availability.set(item.id, { disabled: !!item.disabled, reason: item.reason == null ? '' : String(item.reason) });
        }
    } else if (rawAvailability && typeof rawAvailability === 'object') {
        for (const [id, item] of Object.entries(rawAvailability)) {
            if (!item || typeof item !== 'object') continue;
            availability.set(id, { disabled: !!item.disabled, reason: item.reason == null ? '' : String(item.reason) });
        }
    }
    const selectedId = options.selectedId == null ? null : String(options.selectedId);
    let list;
    try { list = root.querySelectorAll('[data-star-id]'); } catch (_) { return 0; }
    let updated = 0;
    for (const button of Array.from(list || [])) {
        if (!button || typeof button.getAttribute !== 'function') continue;
        const id = button.getAttribute('data-star-id');
        if (!id) continue;
        const availabilityState = availability.get(id);
        updateCardButton(button, {
            selected: selectedId != null && id === selectedId,
            disabled: !!(availabilityState && availabilityState.disabled),
            reason: availabilityState ? availabilityState.reason : '',
        });
        updated++;
    }
    return updated;
}

export default {
    faceHtml,
    briefHtml,
    detailHtml,
    faceButtonHtml,
    updateCardButton,
    findCardButton,
    updateCardButtons,
    starCardAriaLabel,
    formatCost,
    escapeHtml,
    escapeAttr,
};
