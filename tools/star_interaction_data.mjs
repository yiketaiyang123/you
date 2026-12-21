/**
 * tools/star_interaction_data.mjs
 * 交互试演用的技能牌数据：解析元素效果、生成星纹卡面与文字数值明细。
 *
 * 这里只做试演数据，不写回引擎。卡面元素章纹调用现有 ui/battle_runes.js，
 * 文字明细直接取 resolveElements 的 effectChain / ops，避免另抄一份规则。
 */
import { resolveElements } from '../src/element_resolver.js';
import { runes, crest, strip, inscription } from '../ui/battle_runes.js';

const ROMAN = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ'];
const ATTR_LABEL = { str: '力量', agi: '敏捷', con: '体质', int: '智力', spi: '精神', per: '精神' };
const MOD_LABEL = { init: '先攻', eva: '闪避', hit: '命中', resist: '抵抗', atk: '攻击', def: '防御', armor: '护甲' };
const TARGET_LABEL = {
    self: '自身',
    singleEnemy: '单个敌方',
    twoEnemies: '2 名敌方',
    threeEnemies: '3 名敌方',
    allEnemies: '全体敌方',
    allAllies: '全体友方',
};

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
const int = (v) => (v == null || v === '' ? '' : String(Math.round(Number(v))));

const presetSpecs = [
    { title: '霜暴回廊', quality: '稀有', options: { elements: 'Ⅲ风 Ⅲ水 Ⅱ水', rarity: '稀有', attribute: '敏捷', coreFunction: '控制', carrier: 'action', targetMode: '3名敌方' } },
    { title: '雷焰霜行', quality: '稀有', options: { elements: 'Ⅲ火 Ⅲ风 Ⅲ水', rarity: '稀有', attribute: '力量', coreFunction: '伤害', carrier: 'attack', targetMode: '3名敌方' } },
    { title: '冰岩守潮', quality: '史诗', options: { elements: 'Ⅳ土 Ⅳ土 Ⅳ水 Ⅳ水', rarity: '史诗', attribute: '体质', coreFunction: '治疗', carrier: 'action', targetMode: '全体友方' } },
    { title: '凝霜领域', quality: '史诗', options: { elements: 'Ⅳ水 Ⅳ水 Ⅳ水 Ⅳ水', rarity: '史诗', attribute: '智力', coreFunction: '控制', carrier: 'action', targetMode: '全体敌方' } },
    { title: '无光权柄', quality: '神话', options: { elements: 'Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥 Ⅵ冥', rarity: '神话', attribute: '精神', coreFunction: '减益', carrier: 'action', targetMode: '全体敌方', promotion: '权柄' } },
    { title: '燎原·裂空终权', quality: '神话', options: { elements: 'Ⅵ火 Ⅵ水 Ⅴ冥 Ⅵ风 Ⅴ土 Ⅵ火', rarity: '神话', attribute: '力量', coreFunction: '伤害', carrier: 'attack', targetMode: '全体敌方' } },
];

function modsText(mods) {
    return Object.entries(mods || {})
        .filter(([, v]) => typeof v === 'number' && v !== 0)
        .map(([k, v]) => `${MOD_LABEL[k] || k} ${v > 0 ? '+' : ''}${v}`)
        .join(' · ');
}

/** 把一条原子效果翻译成人能读的数值；全部取自 effectChain[].ops 的实际字段。 */
function describeOp(op) {
    const b = [];
    if (op.amount != null) {
        if (op.op === 'heal') b.push(int(op.amount) + ' 点治疗');
        else if (op.op === 'healOverTime') b.push(int(op.amount) + ' 点/回合');
        else if (op.op === 'shield') b.push(int(op.amount) + ' 点护盾');
        else if (['damage', 'bounce', 'execute'].includes(op.op)) b.push(int(op.amount) + ' 点伤害');
        else b.push(int(op.amount));
    }
    if (op.dotFlat != null) b.push('每回合 ' + int(op.dotFlat) + ' 点伤害');
    if (op.turns != null) b.push(int(op.turns) + ' 回合');
    if (op.actions != null) b.push('影响 ' + int(op.actions) + ' 次行动');
    if (op.healReducePct != null) b.push('受治疗 -' + int(op.healReducePct) + '%');
    if (op.armorPenPct != null) b.push('护甲穿透 ' + int(op.armorPenPct) + '%');
    if (op.maxTargets != null) b.push('最多 ' + int(op.maxTargets) + ' 个目标');
    if (op.count != null) b.push(int(op.count) + ' 项');
    if (op.capPct != null) b.push('单次上限 ' + int(op.capPct) + '%');
    if (op.thresholdPct != null) b.push('触发阈值 ' + int(op.thresholdPct) + '%');
    if (op.mods && Object.keys(op.mods).length) b.push(modsText(op.mods));
    if (op.resistAttr) b.push((ATTR_LABEL[op.resistAttr] || op.resistAttr) + '对抗');
    if (op.zoneSide) b.push(op.zoneSide === 'enemy' ? '敌方区域' : '友方区域');
    if (op.when && op.when !== 'now') b.push(op.when === 'onHit' ? '命中后' : '事件触发');
    if (Array.isArray(op.ops) && op.ops.length) {
        b.push('区域效果：' + op.ops.map((x) => `${x.name || x.id}（${describeOp(x)}）`).join('；'));
    }
    return b.join(' · ');
}

function opsHTML(ops, state) {
    if (!ops || !ops.length) return '';
    return '<ul class="op-list">' + ops.map((op) => {
        const text = describeOp(op);
        return `<li><b>${esc(op.name || op.id || '效果')}</b><span>${esc(text || state)}</span></li>`;
    }).join('') + '</ul>';
}

function chainRow(entry, index) {
    const nums = entry.numbers || {};
    const chips = [];
    if (entry.levelSum != null) chips.push('等级和 ' + entry.levelSum);
    if (nums.budget != null) chips.push('预算 ' + nums.budget);
    return '<section class="chain-row">'
        + '<div class="chain-head"><span class="tier">' + esc(entry.tier || '') + '</span><b>' + esc(entry.name || '元素效果') + '</b><em>' + chips.join(' · ') + '</em></div>'
        + '<p class="chain-sum">' + esc(entry.summary || '') + '</p>'
        + opsHTML(entry.ops || [], '按技能描述生效')
        + '<div class="chain-meta">'
        + (entry.trigger ? '<span>触发：' + esc(entry.trigger) + '</span>' : '')
        + (entry.duration ? '<span>持续：' + esc(entry.duration) + '</span>' : '')
        + (entry.carrier ? '<span>' + (entry.carrier === 'attack' ? '攻击技能' : '动作技能') + '</span>' : '')
        + '</div>'
        + (entry.roll ? '<div class="chain-roll">' + esc(entry.roll) + '</div>' : '')
        + '</section>';
}

function detailHTML(full, rs, quality) {
    const typeLabel = full.carrier === 'attack' ? 'ATTACK' : 'ACTION';
    const typeCn = full.carrier === 'attack' ? '攻击技能' : '动作技能';
    const target = TARGET_LABEL[full.targetMode] || full.targetMode || '按技能描述';
    const chain = Array.isArray(full.effectChain) ? full.effectChain : [];
    const elementHTML = rs.map((r) => `<span class="el-token" style="color:${r.color}">${esc(r.name)} ${ROMAN[r.lv] || ''}</span>`).join('<i class="dot">·</i>');
    const rows = chain.length ? chain.map(chainRow).join('') : '<p class="dim">没有组合效果链</p>';
    return '<div class="sel-top">'
        + `<span class="sel-type ${full.carrier === 'attack' ? 'atk' : 'act'}">${typeLabel}</span>`
        + `<div class="sel-title-wrap"><div class="sel-name">${esc(full.name || '元素技能')}</div><div class="sel-sub">${esc(quality)}${full.rank ? ' · ' + esc(full.rank) : ''} · ${typeCn} · ${esc(target)}</div></div>`
        + '</div>'
        + `<div class="sel-elements"><span class="sel-k">元素构成</span><div class="el-line">${elementHTML}</div></div>`
        + `<div class="sel-facts"><span>关联属性 ${esc(ATTR_LABEL[full.attribute] || full.attribute || '—')}</span><span>等级和 ${full.levelSum ?? '—'}</span><span>${chain.length} 段组合词条</span></div>`
        + `<div class="sel-chain">${rows}</div>`;
}

function buildCards() {
    return presetSpecs.map((spec, index) => {
        const full = resolveElements(spec.options);
        const rs = runes({ name: spec.title, resolvedEffect: full, elements: full.elements });
        const type = full.carrier === 'attack' ? 'attack' : 'action';
        const typeLabel = type === 'attack' ? 'ATTACK' : 'ACTION';
        const spaced = typeLabel.split('').join(' ');
        const rune = rs[0]?.color || '#f2cf81';
        const n = rs.length;
        const face = `<span class="star-card" data-n="${n}" style="--rune:${rune}">`
            + `<small class="sc-kicker">◇　${spaced}　◇</small>`
            + `<span class="sc-crest">${crest(rs)}</span>`
            + `<span class="sc-name${spec.title.length > 6 ? ' long' : ''}">${esc(spec.title)}</span>`
            + `<span class="vr-strip sc-strip" data-n="${n}">${strip(rs)}</span>`
            + `<small class="sc-insc">${esc(inscription(rs))}</small>`
            + `</span>`;
        const final = full.effectChain[full.effectChain.length - 1] || {};
        const finalNums = final.numbers || {};
        const allyCard = full.targetMode === 'allAllies' || full.targetMode === 'self';
        const target = (TARGET_LABEL[full.targetMode] || full.targetMode || '按技能描述').replace(/\s+/g, '');
        const isAttack = type === 'attack';
        const targetText = `［${target}］`;
        const effectNames = (final.ops || []).map((op) => op.name || op.id).filter(Boolean);
        const namesText = effectNames.length ? `［${effectNames.join('、')}］` : '';
        const power = Math.max(0, Math.round(Number(finalNums.directDamage) || 0));
        const effectLine = isAttack
            ? `对${targetText}造成［${power} 点伤害］${namesText ? '，附带' + namesText : ''}。`
            : (allyCard
                ? `为${targetText}提供${namesText || '［友方增益］'}。`
                : `对${targetText}施加${namesText || '［效果］'}。`);
        const tags = `［${ATTR_LABEL[full.attribute] || full.attribute || '—'}］［${target}］［核心功能：${full.coreFunction || '—'}］`
            + (isAttack ? `［威力：${power}］` : '')
            + (full.rank ? `［特性：${full.rank}］` : '');
        const elementLine = rs.map((r) => `${ROMAN[r.lv] || ''}${r.name}`).join(' ');
        const chainLine = (full.effectChain || []).map((e) => e.name).filter(Boolean).join(' → ');
        const description = final.summary || full.summary || '';
        const briefHtml = '<div class="brief-skill">'
            + `<h3 class="brief-name">${esc(spec.title)}</h3>`
            + `<p class="brief-line"><span class="bk">品质：</span><span class="bv">${esc(spec.quality)}</span></p>`
            + '<p class="brief-line"><span class="bk">类型：</span><span class="bv">主动</span></p>'
            + `<p class="brief-line"><span class="bk">消耗：</span><span class="bv">［${isAttack ? '攻击' : '动作'}：—］</span></p>`
            + `<p class="brief-line"><span class="bk">标签：</span><span class="bv">${esc(tags)}</span></p>`
            + `<p class="brief-line brief-combo"><span class="bk">组合词条：</span><span class="bv">${esc(chainLine || '—')}</span></p>`
            + '<p class="brief-line"><span class="bk">效果：</span></p>'
            + `<p class="brief-effect">${esc(effectLine)}</p>`
            + `<p class="brief-line"><span class="bk">元素：</span><span class="bv">${esc(elementLine)}</span></p>`
            + `<p class="brief-line"><span class="bk">描述：</span><span class="bv">${esc(description)}</span></p>`
            + '</div>';
        return {
            index,
            title: spec.title,
            quality: spec.quality,
            type,
            typeLabel,
            typeCn: type === 'attack' ? '攻击技能' : '动作技能',
            target: TARGET_LABEL[full.targetMode] || full.targetMode || '按技能描述',
            targetMode: full.targetMode || '',
            style: full.style || '',
            coreFunction: full.coreFunction || '',
            summary: full.summary || '',
            rank: full.rank || null,
            elementText: inscription(rs),
            faceHtml: face,
            detailHtml: detailHTML(full, rs, spec.quality),
            briefHtml,
            use: {
                ally: allyCard,
                damage: Math.max(0, Math.round(Number(finalNums.directDamage) || 0)),
                heal: Math.max(0, Math.round(Number(finalNums.heal) || 0)),
                shield: Math.max(0, Math.round(Number(finalNums.shield) || 0)),
                statusNames: (final.ops || []).map((op) => op.name || op.id).filter(Boolean).slice(0, 3),
            },
        };
    });
}

export const STARCARDS = buildCards();
export const CARD_TYPE_LABELS = Object.fromEntries(STARCARDS.map((c) => [c.title, c.typeLabel.split('').join(' ')]));
